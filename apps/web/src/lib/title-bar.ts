/**
 * The desktop app's own window on a Mac (apps/desktop/shell; docs/notes/desktop.md, "The top bar
 * in the title bar"): the window's title bar lies over the page, so the top bar is the title bar.
 * The shell says so on the root element before the page loads; nothing else sets it, and a
 * browser never has it. The sizes are in index.css.
 */
export const inMacTitleBar = (): boolean => typeof document !== "undefined" && document.documentElement.dataset.titleBar === "mac";
