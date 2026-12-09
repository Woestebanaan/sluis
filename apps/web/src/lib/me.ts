/**
 * Who "me" is, for Mine: whom the settings page names under each connection (the read token's owner, or whom I chose there), or the person
 * I picked in this browser. And what Mine counts as open.
 */
import type { Meta } from "@planner/core";
import { useCallback, useState } from "react";
import { useMeta } from "./queries";
import { remember, remembered } from "./remembered";

const ME_KEY = "planner.me";

/**
 * The people I am. The settings page says so (meta.me); while it names nobody, I pick myself once,
 * remembered in this browser.
 */
export function useMe() {
  const { data: meta } = useMeta();
  const [picked, setPicked] = useState(pickedMe);
  const pick = useCallback((id: string) => {
    remember(ME_KEY, id);
    setPicked(id);
  }, []);
  return { ...meOf(meta, picked), loaded: meta !== undefined, pick };
}

/** Whom I picked as me in this browser, or "". */
const pickedMe = (): string => remembered(ME_KEY, (text) => text, "");

/** The people I am, and where that came from: the settings page, or whom I picked in this browser. */
function meOf(meta: Meta | undefined, picked: string): { ids: string[]; from: "settings" | "picked" | null } {
  const fromSettings = meta?.me ?? [];
  if (fromSettings.length > 0) return { ids: fromSettings, from: "settings" };
  // A person the sync no longer has doesn't count.
  const pickedKnown = picked !== "" && (meta?.people ?? []).some((person) => person.id === picked);
  return pickedKnown ? { ids: [picked], from: "picked" } : { ids: [], from: null };
}
