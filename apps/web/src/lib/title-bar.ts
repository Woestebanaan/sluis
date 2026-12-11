/**
 * The desktop app's own window (apps/desktop/shell; docs/notes/desktop.md, "The top bar in the
 * title bar" and "On Windows and Linux too"): the window has no title bar of its own, so the top
 * bar is the title bar. The shell says on which system on the root element before the page
 * loads; nothing else sets it, and a browser never has it. The sizes are in index.css.
 *
 * On a Mac the window's three buttons are the system's, over the bar's left end. On Windows and
 * Linux they are the page's, at the bar's right end, and they ask the shell to minimize, maximize
 * and close the window (lib/shell.ts), which the shell allows there alone
 * (capabilities/window-buttons.json); the app's icon is the page's too, at the bar's left end
 * (components/window-buttons.tsx).
 */
import { z } from "zod";
import { shellInvoke } from "./shell";

export type TitleBar = "mac" | "windows" | "linux";

/** On which system's window the top bar is the title bar, or nothing in a browser. */
export function titleBar(): TitleBar | undefined {
  if (typeof document === "undefined") return undefined;
  const value = document.documentElement.dataset.titleBar;
  return value === "mac" || value === "windows" || value === "linux" ? value : undefined;
}

/** Whether the page draws the window's buttons: on Windows and Linux, where the window has none of its own. */
export const drawsWindowButtons = (bar: TitleBar | undefined): boolean => bar === "windows" || bar === "linux";

/** What the window's buttons ask the shell: Tauri's own commands for the window the page is in. */
export type WindowAction = "minimize" | "toggle_maximize" | "close";

/** Minimizes, maximizes or restores, or closes the window; nothing in a browser. Closing it quits sluis, as the system's own button did. */
export async function windowAction(target: Window, action: WindowAction): Promise<void> {
  await shellInvoke(target)?.(`plugin:window|${action}`);
}

/** Whether the window fills the screen, which the middle button shows; false in a browser, and when the shell doesn't answer. */
export async function windowMaximized(target: Window): Promise<boolean> {
  const answer = await shellInvoke(target)?.("plugin:window|is_maximized");
  return z.boolean().catch(false).parse(answer);
}
