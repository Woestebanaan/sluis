/**
 * What's new (PLAN.md M27, step 9d), as VS Code opens its release notes: once, on a new version's
 * first start, the changelog's entries since the version that opened the data folder before
 * (GET /api/version, the desktop app's), whether the update came from the app or was installed by
 * hand. Closed, it doesn't come back for that version: the window remembers which it showed. The
 * command menu's What's new opens it again, with the entry of the version that runs.
 *
 * The entries come from CHANGELOG.md at the repository's root, which the web build carries
 * (lib/changelog.ts), loaded only when there's something to show.
 */
import { useQuery } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { changelogEntries, compareVersions, entriesBetween, entryFor, type ChangelogEntry } from "@/lib/changelog";
import { useAppVersion } from "@/lib/queries";
import { remember, remembered } from "@/lib/remembered";

/** The version whose What's new this window showed last. */
const SHOWN_KEY = "planner.whatsNewShown";

/** Asked for from the command menu. */
let asked = false;
const listeners = new Set<() => void>();
const setAsked = (value: boolean) => {
  asked = value;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Opens What's new with the entry of the version that runs. */
export const showWhatsNew = (): void => setAsked(true);

const loadChangelog = async (): Promise<ChangelogEntry[]> => changelogEntries((await import("../../../../CHANGELOG.md?raw")).default);

export function WhatsNew() {
  const version = useAppVersion().data;
  const wanted = useSyncExternalStore(subscribe, () => asked);
  const running = version?.version ?? __SLUIS_ABOUT__.version;
  const after = version?.lastOpenedBy;
  // A new version's first start: something came before it, older than it, and its What's new isn't shown yet.
  const firstStart = !!version && !!after && compareVersions(after, version.version) < 0 && remembered(SHOWN_KEY, (text) => text, "") !== version.version;
  const changelog = useQuery({ queryKey: ["changelog"], queryFn: loadChangelog, enabled: firstStart || wanted, staleTime: Infinity, retry: false });
  const [closed, setClosed] = useState(false);

  const entries = changelog.data ? (wanted || !after ? [entryFor(changelog.data, running)].filter((entry) => entry !== undefined) : entriesBetween(changelog.data, after, running)) : [];
  // On its own, only with something to say; asked for, it says when there's nothing.
  const open = changelog.isSuccess && (wanted || (!closed && firstStart && entries.length > 0));
  const close = () => {
    if (firstStart && version) remember(SHOWN_KEY, version.version);
    setClosed(true);
    setAsked(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>What's new in sluis {running}</DialogTitle>
          <DialogDescription>{!wanted && after ? `Since sluis ${after}, the version you had before.` : "This version's changes."}</DialogDescription>
        </DialogHeader>
        <div className="-mx-6 flex max-h-[60vh] flex-col gap-4 overflow-y-auto px-6 text-sm">
          {entries.length === 0 && <p className="text-muted-foreground">The changelog has nothing for this version.</p>}
          {entries.map((entry) => (
            <section key={entry.version} aria-label={`sluis ${entry.version}`} className="flex flex-col gap-1.5">
              {entries.length > 1 && (
                <h3 className="font-medium">
                  sluis {entry.version} {entry.after && <span className="font-normal text-muted-foreground">{entry.after}</span>}
                </h3>
              )}
              <Markdown>{entry.body}</Markdown>
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button onClick={close}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
