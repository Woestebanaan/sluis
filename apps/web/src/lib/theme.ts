/**
 * Which theme the page is in, for what CSS can't colour: the start page's island (PLAN.md section
 * 15), drawn on a canvas. It reads the `dark` class main.tsx keeps on the root, as Tailwind's
 * `dark:` does, and follows it.
 */
import { useSyncExternalStore } from "react";

function onChange(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

export const useTheme = (): "dark" | "light" => useSyncExternalStore(onChange, () => (document.documentElement.classList.contains("dark") ? "dark" : "light"));
