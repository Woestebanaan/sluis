/**
 * A terminal's files, beside its screen (PLAN.md M31, "How the work comes home"): what's under
 * its /workspace, each marked new, changed or as it went in, and their downloads: one file, what
 * changed, or all of it with its .git, as a .tar sluis wrote. Nothing here changes a file, mine
 * or the container's: what comes home is a download, and where it goes is mine to say.
 */
import type { Terminal, TerminalFiles } from "@planner/core";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Download, Loader2, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys } from "@/lib/queries";

type FileRow = TerminalFiles["files"][number];

const MARK_WORDS: Record<FileRow["mark"], string> = { new: "new", changed: "changed", same: "" };

/** One file, as a link that downloads it. */
function FileLink({ terminal, file }: { terminal: Terminal; file: FileRow }) {
  const slash = file.path.lastIndexOf("/");
  return (
    <a
      href={api.terminalFileAddress(terminal.id, file.path)}
      download
      title={`Download ${file.path}`}
      className="group flex items-baseline gap-2 rounded-sm px-2 py-0.5 text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {/* Cut at its start when it's long, so the file's own name stays. */}
      <span className="min-w-0 flex-1 truncate text-left font-mono" dir="rtl">
        <bdi>
          <span className="text-muted-foreground">{file.path.slice(0, slash + 1)}</span>
          {file.path.slice(slash + 1)}
        </bdi>
      </span>
      {file.mark !== "same" && <span className={cn("shrink-0", file.mark === "new" ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>{MARK_WORDS[file.mark]}</span>}
      <Download className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
    </a>
  );
}

export function FilesPanel({ terminal, onClose }: { terminal: Terminal; onClose: () => void }) {
  const files = useQuery({ queryKey: [...queryKeys.terminals, "files", terminal.id, terminal.state], queryFn: () => api.terminalFiles(terminal.id), refetchOnWindowFocus: true });
  const [showSame, setShowSame] = useState(false);
  const all = files.data?.files ?? [];
  const touched = all.filter((file) => file.mark !== "same");
  const same = all.filter((file) => file.mark === "same");
  const count = (mark: FileRow["mark"]) => all.filter((file) => file.mark === mark).length;
  const summary = [count("new") && `${count("new")} new`, count("changed") && `${count("changed")} changed`, files.data?.removed.length && `${files.data.removed.length} removed`].filter(Boolean).join(", ");
  return (
    <aside aria-label="Files" className="flex w-72 shrink-0 flex-col border-l bg-background">
      <header className="flex items-center gap-1 border-b px-3 py-1.5 text-sm">
        <h2 className="flex-1 font-medium">Files</h2>
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Look again" disabled={files.isFetching} onClick={() => void files.refetch()}>
          <RefreshCw className={cn(files.isFetching && "animate-spin")} />
        </Button>
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Close the files" onClick={onClose}>
          <X />
        </Button>
      </header>
      {files.isPending ? (
        <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Asking its container…
        </p>
      ) : files.isError ? (
        <p role="alert" className="px-3 py-2 text-xs text-destructive">
          {errorMessage(files.error)}
        </p>
      ) : files.data.cant ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{files.data.cant} Download all still works where it has tar.</p>
      ) : (
        <>
          <p className="px-3 pt-2 text-xs text-muted-foreground">{summary ? `${summary} since the start.` : "Nothing new or changed since the start."}</p>
          <div className="flex gap-2 px-3 py-2">
            <Button asChild={touched.length > 0} variant="outline" size="xs" disabled={touched.length === 0}>
              {touched.length > 0 ? (
                <a href={api.terminalArchiveAddress(terminal.id, "changed")} download>
                  What changed
                </a>
              ) : (
                <span>What changed</span>
              )}
            </Button>
            <Button asChild variant="outline" size="xs">
              <a href={api.terminalArchiveAddress(terminal.id, "all")} download title="All of /workspace, with each .git, as a .tar">
                All
              </a>
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2">
            {touched.map((file) => (
              <FileLink key={file.path} terminal={terminal} file={file} />
            ))}
            {same.length > 0 && (
              <button type="button" className="mt-1 px-2 text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setShowSame(!showSame)}>
                {showSame ? "Hide" : "Show"} {same.length} as {same.length === 1 ? "it" : "they"} went in
              </button>
            )}
            {showSame && same.map((file) => <FileLink key={file.path} terminal={terminal} file={file} />)}
            {files.data.removed.length > 0 && (
              <p className="mt-2 px-2 text-xs text-muted-foreground">
                Removed: <span className="font-mono">{files.data.removed.join(", ")}</span>
              </p>
            )}
            {files.data.more && <p className="mt-2 px-2 text-xs text-muted-foreground">There are more files than the list shows. All has every one.</p>}
          </div>
        </>
      )}
    </aside>
  );
}
