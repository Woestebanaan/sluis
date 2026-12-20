/**
 * Everything that happened to every work item, newest first and grouped by day: changes
 * made from here, changes the sync found in the tools, and drafts. Drafts that wait for
 * me come first, with Apply and Discard, as in an item's details. Older entries load as the page scrolls. The
 * search keeps what happened to the items whose id or title it matches; the api does the
 * matching (packages/db/src/activity.ts), so older pages are searched too.
 */
import { useLocation } from "@tanstack/react-router";
import { Loader2, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ActivityFeed } from "@/components/activity-feed";
import { Problem } from "@/components/item-actions";
import { RequestProblem } from "@/components/problem-notice";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useActivity } from "@/lib/queries";

/** How long typing pauses before the search goes out. */
const SEARCH_PAUSE_MS = 250;

/** The search as it's typed, and the same once typing pauses. */
function useSearch(): [typed: string, setTyped: (text: string) => void, search: string] {
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return [typed, setTyped, search];
}

function SearchBox({ value, onChange, busy }: { value: string; onChange: (text: string) => void; busy: boolean }) {
  return (
    <InputGroup className="max-w-md">
      <InputGroupAddon>{busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Search aria-hidden />}</InputGroupAddon>
      <InputGroupInput
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
        placeholder="Filter by id or title"
        aria-label="Filter the activity by an item's id or title"
        // The browser's own clear button would sit beside this one.
        className="[&::-webkit-search-cancel-button]:appearance-none"
        autoComplete="off"
        spellCheck={false}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" aria-label="Clear the filter" title="Clear the filter" onClick={() => onChange("")}>
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/** Loads the next page when it scrolls into view, and is a button for when that doesn't happen. */
function LoadOlder({ activity }: { activity: ReturnType<typeof useActivity> }) {
  const ref = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = activity;

  useEffect(() => {
    const element = ref.current;
    if (!element || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver(
      ([seen]) => {
        if (seen?.isIntersecting) void fetchNextPage();
      },
      { rootMargin: "400px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  if (!hasNextPage) return <p className="text-center text-xs text-muted-foreground">Nothing older.</p>;
  return (
    <div ref={ref} className="flex flex-col items-center gap-2">
      {isFetchNextPageError && <Problem text={activity.error?.message ?? "Couldn't load older activity."} />}
      <Button variant="outline" size="sm" className="pointer-coarse:h-11" disabled={activity.isFetchingNextPage} onClick={() => void fetchNextPage()}>
        {activity.isFetchingNextPage ? "Loading older activity…" : isFetchNextPageError ? "Try again" : "Show older activity"}
      </Button>
    </div>
  );
}

export function ActivityPage() {
  const [typed, setTyped, search] = useSearch();
  const activity = useActivity(search);
  const pages = activity.data?.pages;
  // The entries on screen are an earlier search's while this one loads.
  const searching = activity.isPlaceholderData || (typed.trim() !== search && typed.trim() !== "");
  // A toast for a deleted item links to its change's entry: /activity#change-…, or #draft-… for one that didn't go through.
  const highlight = useLocation({ select: (location) => location.hash }) || undefined;

  // The entry shows once its page has loaded, and the router can't scroll to it before that.
  useEffect(() => {
    if (highlight && pages) document.getElementById(highlight)?.scrollIntoView({ block: "center" });
  }, [highlight, pages]);

  if (!pages) {
    if (activity.isError) return <RequestProblem error={activity.error} onRetry={() => void activity.refetch()} />;
    return <Skeleton className="m-4 min-h-60 flex-1" aria-label="Loading" />;
  }
  const entries = pages.flatMap((page) => page.entries);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Activity</h1>
          <p className="text-sm text-muted-foreground">
            What happened to your work items, newest first: changes made here, changes the sync found in Jira, Azure DevOps and GitHub, and drafts.
          </p>
        </header>
        <SearchBox value={typed} onChange={setTyped} busy={searching} />
        <Card className="py-4" aria-busy={searching || undefined}>
          <CardContent className="px-4">
            <ActivityFeed
              waiting={pages[0]?.waiting ?? []}
              entries={entries}
              heading="h2"
              stickyDays
              empty={
                search
                  ? { title: "Nothing found", description: `Nothing happened to an item whose id starts with "${search}" or whose title has those words. Try fewer words, or part of the id.` }
                  : {
                      title: "Nothing has happened yet",
                      description: "Changes show up here after the first sync, and whenever you change something from this app.",
                    }
              }
              footer={entries.length > 0 && <LoadOlder activity={activity} />}
              highlight={highlight}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
