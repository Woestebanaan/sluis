/**
 * A value that follows another once it has stood still for a while: what's typed, before it's
 * asked about (the command menu's search, lib/command-search.ts; the model server's list on the
 * settings page, components/ai-settings.tsx).
 */
import { useEffect, useState } from "react";

export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}
