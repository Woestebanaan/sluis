/** Whether shortcuts read ⌘ rather than Ctrl here. */
export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Whether a command to copy is written for PowerShell, Windows' own shell, rather than a Mac's or Linux's. */
export const isWindows = () => typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);

/**
 * Whether a key was pressed in a field: "/" is a character there, not a way to open the menu
 * (command-menu.tsx), and so are the arrows beside the search field (nav-history.tsx).
 */
export const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
