/** Query keys and the hooks shared across the app. */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "./api";
import { remember, remembered } from "./remembered";

export const queryKeys = {
  meta: ["meta"] as const,
  views: ["view"] as const,
  items: ["item"] as const,
  activity: ["activity"] as const,
  drafts: ["drafts"] as const,
  chats: ["chats"] as const,
  jobs: ["jobs"] as const,
  settings: ["settings"] as const,
  notifications: ["settings", "notifications"] as const,
  // Under "settings": a connection's form saves a secret too, and the list follows it.
  secrets: ["settings", "secrets"] as const,
  reset: ["reset"] as const,
  version: ["version"] as const,
};

export function useMeta() {
  return useQuery({ queryKey: queryKeys.meta, queryFn: api.meta });
}

/** What the api last said about AI, kept in this window for a load that's still asking. */
const AI_KEY = "planner.ai";

/**
 * Whether AI is on (Settings, under AI). Off, nothing of the agent shows: its sidebar, Ask the
 * agent, and the buttons that have it write. Until the api says, it's what the api said last in
 * this window, so a load doesn't show the agent a moment later; off when it never said.
 */
export function useAiOn(): boolean {
  const said = useQuery({ queryKey: queryKeys.meta, queryFn: api.meta, select: (meta) => meta.ai }).data;
  useEffect(() => {
    if (said !== undefined) remember(AI_KEY, said ? "on" : "off");
  }, [said]);
  return said ?? remembered(AI_KEY, (text) => (text === "on" ? true : text === "off" ? false : undefined), false);
}

/** The tags in use (PLAN.md M17). Under the views' key, so every sync and every applied draft counts them again. */
export function useTags() {
  return useQuery({ queryKey: [...queryKeys.views, "tags"], queryFn: api.tags, staleTime: 60_000 });
}

/** `enabled: false` waits, for a sidebar with nothing selected yet. */
export function useItem(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: [...queryKeys.items, id], queryFn: () => api.item(id), enabled: options.enabled ?? true });
}

/** Everything that happened, newest first, a page at a time. `search` keeps what happened to the items it matches. */
export function useActivity(search = "") {
  return useInfiniteQuery({
    queryKey: search ? [...queryKeys.activity, { search }] : queryKeys.activity,
    queryFn: ({ pageParam }) => api.activity(pageParam, search || undefined),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next,
    // The entries already shown stay while a new search loads, instead of the page going blank at each letter.
    placeholderData: (previous) => previous,
  });
}

/** How often the jobs are read again while a run goes or waits, and while none does. */
const JOBS_BUSY_MS = 1_000;
const JOBS_IDLE_MS = 15_000;

/** The worker's jobs, for the settings page: read again every second while one runs or waits, so it shows when it ends. */
export function useJobs() {
  return useQuery({
    queryKey: queryKeys.jobs,
    queryFn: api.jobs,
    refetchInterval: (query) => (query.state.data?.jobs.some((job) => job.running || job.queued > 0) ? JOBS_BUSY_MS : JOBS_IDLE_MS),
  });
}

/** The connections and the models, as the settings page shows them: never a token, only whether one is saved. */
export function useSettings() {
  return useQuery({ queryKey: queryKeys.settings, queryFn: api.settings });
}

/** Settings, Secrets: the tokens and keys by name, with what they're for and which settings use them. Never a value. */
export function useSecrets() {
  return useQuery({ queryKey: queryKeys.secrets, queryFn: api.secrets });
}

/** Settings, Notifications: which kinds show, and whether a comment's first words do. */
export function useNotificationSettings() {
  return useQuery({ queryKey: queryKeys.notifications, queryFn: api.notificationSettings });
}

/**
 * Which run of sluis answers, for Settings' Reset. Only the desktop app answers it: Playwright's
 * api has no such route, so the question fails there once, isn't asked again, and the page lists no Reset.
 */
export function useResetStatus() {
  return useQuery({ queryKey: queryKeys.reset, queryFn: api.resetStatus, retry: false, staleTime: Infinity });
}

/** The version that runs and the one before it, from the desktop app; an error elsewhere, where What's new doesn't show by itself. */
export function useAppVersion() {
  return useQuery({ queryKey: queryKeys.version, queryFn: api.version, retry: false, staleTime: Infinity });
}

/** Drafts that wait for me, oldest first: the order they apply in. */
export function useDrafts() {
  return useQuery({ queryKey: [...queryKeys.drafts, "waiting"], queryFn: api.drafts });
}

