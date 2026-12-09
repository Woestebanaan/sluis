/** Whether shortcuts read ⌘ rather than Ctrl here. */
export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);
