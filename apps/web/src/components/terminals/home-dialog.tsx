/**
 * Update originals' yes (PLAN.md M31, "How the work comes home"; CLAUDE.md, hard rule 9): each
 * ticked file with what's at its place in my folder now. Mine that changed since the start come
 * first, in red, since the terminal's version overwrites them; then what's replaced, what's made,
 * and what doesn't go home, with why. Nothing is written before my click on its button, and
 * nothing is kept of what's overwritten (decided 2026-12-15).
 */
import type { HomeLook, HomeResult, Terminal } from "@planner/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys } from "@/lib/queries";

type Look = HomeLook["files"][number];

const HERE_WORDS: Record<NonNullable<Look["here"]>, string> = { changed: "changed", made: "made since the start", removed: "removed since the start" };

const filesWord = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

/** A folder of mine as I'd write it: my home as ~. */
const shortPath = (path: string) => path.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");

function Group({ title, files, tone = "plain", note, side }: { title: string; files: Look[]; tone?: "plain" | "red" | "muted"; note?: string; side?: (file: Look) => string | undefined }) {
  if (files.length === 0) return null;
  return (
    <section aria-label={title} className={cn("flex flex-col gap-1 rounded-md border px-3 py-2", tone === "red" && "border-destructive/40 bg-destructive/5")}>
      <h3 className={cn("flex items-center gap-1.5 text-xs font-medium", tone === "red" && "text-destructive", tone === "muted" && "text-muted-foreground")}>
        {tone === "red" && <TriangleAlert className="size-3.5" aria-hidden />}
        {title}
        <span className="font-normal tabular-nums text-muted-foreground">{files.length}</span>
      </h3>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      <ul className="flex max-h-36 flex-col gap-0.5 overflow-y-auto">
        {files.map((file) => (
          <li key={file.path} className="flex items-baseline gap-2 text-xs">
            <span className={cn("min-w-0 flex-1 truncate font-mono", tone === "red" && "text-destructive", tone === "muted" && "text-muted-foreground")} title={file.to ?? file.path}>
              {file.path}
            </span>
            {side?.(file) && <span className="shrink-0 text-muted-foreground">{side(file)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function HomeDialog({ terminal, paths, onOpenChange, onDone }: { terminal: Terminal; paths: string[]; onOpenChange: (open: boolean) => void; onDone: (result: HomeResult) => void }) {
  const look = useQuery({ queryKey: [...queryKeys.terminals, "home", terminal.id, ...paths], queryFn: () => api.terminalHomeLook(terminal.id, paths), staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const files = look.data?.files ?? [];
  const yours = files.filter((file) => file.state === "yours");
  const replaces = files.filter((file) => file.state === "replaces");
  const made = files.filter((file) => file.state === "made");
  const not = files.filter((file) => file.state === "not");
  const going = [...yours, ...replaces, ...made];
  const write = useMutation({
    mutationFn: () =>
      api.terminalHome(
        terminal.id,
        going.map((file) => file.path),
        yours.map((file) => file.path),
      ),
    onSuccess: onDone,
  });
  const roots = terminal.folders.filter((folder) => going.some((file) => file.path.startsWith(`${folder.name}/`)));
  return (
    <Dialog open onOpenChange={(open) => !write.isPending && onOpenChange(open)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Update the originals?</DialogTitle>
          <DialogDescription>
            {look.isPending ? (
              "Looking at your folder…"
            ) : going.length === 0 ? (
              "None of the ticked files can go back into your folder."
            ) : (
              <>
                {filesWord(going.length)} from the terminal go into{" "}
                {roots.map((folder, at) => (
                  <span key={folder.path}>
                    {at > 0 && ", "}
                    <span className="font-mono text-foreground">{shortPath(folder.path)}</span>
                  </span>
                ))}
                . Nothing is kept of what they replace.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {look.isPending && <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" aria-hidden />}
        {look.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(look.error)}
          </p>
        )}
        <div className="flex flex-col gap-2">
          <Group title="Changed in your folder since the start" tone="red" note="The terminal's version overwrites yours." files={yours} side={(file) => (file.here ? HERE_WORDS[file.here] : undefined)} />
          <Group title="Replaces yours, as it went in" files={replaces} />
          <Group title="New in your folder" files={made} />
          <Group title="Not written" tone="muted" files={not} side={(file) => file.why} />
        </div>
        {write.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(write.error)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={write.isPending} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" variant={yours.length > 0 ? "destructive" : "default"} disabled={going.length === 0 || write.isPending} onClick={() => write.mutate()}>
            {write.isPending && <Loader2 className="animate-spin" aria-hidden />}
            {yours.length > 0 ? `Overwrite and update ${filesWord(going.length)}` : `Update ${filesWord(going.length)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
