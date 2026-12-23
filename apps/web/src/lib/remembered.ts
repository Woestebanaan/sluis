/**
 * Small conveniences remembered in this browser: a sidebar's width, whether it's collapsed.
 * Storage can be blocked or cleared; then things start the usual way, so nothing here may matter.
 */
import type { z } from "zod";

/** What's remembered under `key`, or `fallback` when nothing is or `parse` doesn't accept it. */
export function remembered<T>(key: string, parse: (text: string) => T | undefined, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return (text === null ? undefined : parse(text)) ?? fallback;
  } catch {
    return fallback;
  }
}

/** What's kept as JSON under `key`, when it's in the shape `schema` says; undefined when nothing is, or something else. */
export const rememberedAs = <T>(key: string, schema: z.ZodType<T>): T | undefined => remembered(key, (text) => schema.safeParse(JSON.parse(text)).data, undefined);

export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Only a convenience.
  }
}
