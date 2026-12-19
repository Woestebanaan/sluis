/**
 * A terminal's files, beside its screen (PLAN.md M31, "How the work comes home"): what's under
 * its /workspace as a tree, each file marked new, changed or as it went in, and each removed one
 * in its place. Files are ticked, alone or a folder at a time, and the ticked ones are downloaded
 * as one .tar sluis wrote, or written back into the folders they were copied from with Update
 * originals, behind a yes that shows each one and where it goes (home-dialog.tsx; CLAUDE.md,
 * hard rule 9). All of /workspace, each .git with it, downloads from the bar. The view shows what
 * changed, or all of it.
 */
import type { HomeResult, Terminal } from "@planner/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Archive, Check, ChevronRight, Download, File, FileDiff, Folder, FolderOpen, FolderTree, Loader2, RefreshCw, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { HomeDialog } from "@/components/terminals/home-dialog";
import { PARTLY, stateOf } from "@/components/terminals/mcp-tree";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { fileTree, tickable, touched, type FileMark, type FileNode, type FileView, type FolderNode } from "@/lib/file-tree";
import { errorMessage } from "@/lib/format";
import { queryKeys } from "@/lib/queries";

const MARK_WORDS: Record<FileMark, string> = { new: "new", changed: "changed", removed: "removed", same: "" };
const MARK_TONE: Record<FileMark, string> = {
  new: "text-emerald-700 dark:text-emerald-400",
  changed: "text-amber-700 dark:text-amber-400",
  removed: "text-muted-foreground line-through",
  same: "",
};

/** How far in a row of the tree is drawn: one step for each folder over it. */
const indent = (depth: number) => ({ paddingLeft: `${0.25 + depth * 0.875}rem` });

/** One of the two that say which files the tree shows: an icon, as the panel's other buttons. */
const TOGGLE = "size-6 min-w-6 px-0 text-muted-foreground hover:text-foreground data-[state=on]:text-foreground [&_svg:not([class*='size-'])]:size-3.5";

/** A button of the panel's line, with what it does said over it. */
function Tip({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** A tick in the tree: a size smaller than a form's. */
const SMALL_TICK = "size-3.5 rounded-[3px] [&_svg]:size-3";

/** A folder of the tree, with what's under it while it's open. */
function FolderRow({ folder, depth, ticked, isOpen, onTick, onOpen, children }: { folder: FolderNode; depth: number; ticked: Set<string>; isOpen: boolean; onTick: (paths: string[], on: boolean) => void; onOpen: () => void; children: React.ReactNode }) {
  const paths = folder.files.filter(tickable).map((file) => file.path);
  const on = paths.filter((path) => ticked.has(path)).length;
  const changes = folder.files.filter(touched).length;
  return (
    <li role="treeitem" aria-expanded={isOpen} aria-selected={on > 0 && on === paths.length} aria-label={folder.name}>
      <div className="flex h-6 items-center gap-1 rounded-sm pr-1.5 text-[13px] hover:bg-accent" style={indent(depth)}>
        <button type="button" tabIndex={-1} aria-hidden className="text-muted-foreground" onClick={onOpen}>
          <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
        </button>
        <Checkbox aria-label={`Tick ${folder.path}`} className={cn(SMALL_TICK, PARTLY)} checked={stateOf(on, paths.length)} disabled={paths.length === 0} onCheckedChange={() => onTick(paths, on < paths.length)} />
        <button type="button" className="flex min-w-0 flex-1 items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={onOpen}>
          {isOpen ? <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="truncate">{folder.name}</span>
        </button>
        {!isOpen && changes > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{changes}</span>}
      </div>
      {isOpen && <ul role="group">{children}</ul>}
    </li>
  );
}

/** A file of the tree: ticked by its name, downloaded alone from the arrow its row shows. */
function FileRow({ terminal, file, depth, ticked, onTick }: { terminal: Terminal; file: FileNode; depth: number; ticked: boolean; onTick: (paths: string[], on: boolean) => void }) {
  const can = tickable(file);
  return (
    <li role="treeitem" aria-selected={ticked} aria-label={file.name}>
      <div className="group/file flex h-6 items-center gap-1 rounded-sm pr-1.5 text-[13px] hover:bg-accent" style={indent(depth)}>
        {/* Where a folder has its arrow. */}
        <span className="w-3.5 shrink-0" />
        {can ? <Checkbox aria-label={`Tick ${file.path}`} className={SMALL_TICK} checked={ticked} onCheckedChange={(checked) => onTick([file.path], checked === true)} /> : <span className="size-3.5 shrink-0" />}
        <button type="button" tabIndex={-1} disabled={!can} className="flex min-w-0 flex-1 items-center gap-1 text-left enabled:cursor-pointer" onClick={() => onTick([file.path], !ticked)}>
          <File className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className={cn("truncate", MARK_TONE[file.mark])}>{file.name}</span>
        </button>
        {file.mark !== "same" && <span className={cn("shrink-0 text-xs", can ? MARK_TONE[file.mark] : "text-muted-foreground", can && "group-hover/file:hidden group-has-[:focus-visible]/file:hidden")}>{MARK_WORDS[file.mark]}</span>}
        {can && (
          <a
            href={api.terminalFileAddress(terminal.id, file.path)}
            download
            aria-label={`Download ${file.path}`}
            title={`Download ${file.name}`}
            className="hidden shrink-0 rounded-sm text-muted-foreground outline-none group-hover/file:block group-has-[:focus-visible]/file:block hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Download className="size-3.5" />
          </a>
        )}
      </div>
    </li>
  );
}

/** What Update originals did, over the buttons until I close it. */
function HomeLine({ result, onClose }: { result: HomeResult; onClose: () => void }) {
  const [more, setMore] = useState(false);
  const skipped = result.skipped;
  return (
    <div role="status" className="flex flex-col gap-1 border-t bg-muted/40 px-3 py-1.5 text-xs">
      <p className="flex items-start gap-1.5">
        <Check className={cn("mt-0.5 size-3.5 shrink-0", result.written.length > 0 ? "text-emerald-600" : "text-muted-foreground")} aria-hidden />
        <span className="flex-1">
          {result.written.length === 0 ? "No file was written." : `Wrote ${result.written.length} ${result.written.length === 1 ? "file" : "files"} into your folder.`}
          {skipped.length > 0 && (
            <>
              {" "}
              <button type="button" className="underline underline-offset-2" onClick={() => setMore(!more)}>
                {skipped.length} left as {skipped.length === 1 ? "it was" : "they were"}
              </button>
              .
            </>
          )}
        </span>
        <button type="button" aria-label="Close this line" className="rounded-sm text-muted-foreground hover:text-foreground" onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </p>
      {more && (
        <ul className="ml-5 flex max-h-32 flex-col gap-0.5 overflow-y-auto text-muted-foreground">
          {skipped.map((one) => (
            <li key={`${one.path}:${one.why}`}>
              {one.path && <span className="font-mono wrap-anywhere">{one.path}</span>} {one.why}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function FilesPanel({ terminal, onClose }: { terminal: Terminal; onClose: () => void }) {
  const files = useQuery({ queryKey: [...queryKeys.terminals, "files", terminal.id, terminal.state], queryFn: () => api.terminalFiles(terminal.id), refetchOnWindowFocus: true });
  const [chosenView, setView] = useState<FileView>();
  const [ticks, setTicks] = useState<Set<string>>(() => new Set());
  /** The folders I opened or closed, against how each starts: open when something in it changed. */
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  const [home, setHome] = useState(false);
  const [result, setResult] = useState<HomeResult>();
  /** The link a download of ticked files goes through, once the backend kept their list. */
  const link = useRef<HTMLAnchorElement>(null);

  const listed = files.data;
  const changes = listed ? listed.files.filter((file) => file.mark !== "same").length + listed.removed.length : 0;
  const view = chosenView ?? (changes > 0 ? "changed" : "all");
  const ready = listed !== undefined && !listed.cant && !files.isError;
  const tree = ready ? fileTree(listed, view) : undefined;
  // What's ticked, of what's there now: a file gone since is ticked no more.
  const there = new Set(listed?.files.map((file) => file.path) ?? []);
  const ticked = [...ticks].filter((path) => there.has(path)).sort();
  const tickedSet = new Set(ticked);
  const marks = new Map(listed?.files.map((file) => [file.path, file.mark]) ?? []);
  const goesHome = ticked.filter((path) => marks.get(path) !== "same" && terminal.folders.some((folder) => path.startsWith(`${folder.name}/`)));

  const tick = (paths: string[], on: boolean) =>
    setTicks((before) => {
      const next = new Set(before);
      for (const path of paths) {
        if (on) next.add(path);
        else next.delete(path);
      }
      return next;
    });
  const flip = (path: string) =>
    setFlipped((before) => {
      const next = new Set(before);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  const isOpen = (folder: FolderNode) => (view === "changed" || folder.files.some(touched)) !== flipped.has(folder.path);

  const rows = (folder: FolderNode, depth: number): React.ReactNode =>
    folder.children.map((child) =>
      child.kind === "folder" ? (
        <FolderRow key={child.path} folder={child} depth={depth} ticked={tickedSet} isOpen={isOpen(child)} onTick={tick} onOpen={() => flip(child.path)}>
          {rows(child, depth + 1)}
        </FolderRow>
      ) : (
        <FileRow key={child.path} terminal={terminal} file={child} depth={depth} ticked={tickedSet.has(child.path)} onTick={tick} />
      ),
    );

  // More than one: their list is kept first, since an address holds only so many paths.
  const download = useMutation({
    mutationFn: async (paths: string[]) => api.terminalArchiveAddress(terminal.id, "ticked", (await api.terminalTicked(terminal.id, paths)).list),
    onSuccess: (address) => {
      if (!link.current) return;
      link.current.href = address;
      link.current.click();
    },
  });
  const noHome = terminal.folders.length === 0 ? "Nothing was copied in from a folder of yours, so there are no originals." : goesHome.length === 0 && ticked.length > 0 ? "None of the ticked files is new or changed in a folder of yours." : undefined;

  return (
    <aside aria-label="Files" className="flex w-72 shrink-0 flex-col border-l bg-background">
      {/* One line of icons, as the terminal's bar has them: which files on the left, the panel's own on the right. */}
      <header className="flex items-center gap-0.5 border-b px-1.5 py-1">
        {ready && (
          <ToggleGroup type="single" spacing={0.5} value={view} onValueChange={(value) => value && setView(value as FileView)} aria-label="Which files">
            <Tip label={`What changed since the start: ${changes}`}>
              <ToggleGroupItem value="changed" aria-label="What changed" className={TOGGLE}>
                <FileDiff />
              </ToggleGroupItem>
            </Tip>
            <Tip label={`All files: ${listed.files.length}`}>
              <ToggleGroupItem value="all" aria-label="All files" className={TOGGLE}>
                <FolderTree />
              </ToggleGroupItem>
            </Tip>
          </ToggleGroup>
        )}
        <span className="flex-1" />
        <Tip label="Download all of /workspace, with each .git, as a .tar">
          <Button asChild variant="ghost" size="icon-xs" className="text-muted-foreground">
            <a href={api.terminalArchiveAddress(terminal.id, "all")} download aria-label="Download all of /workspace">
              <Archive />
            </a>
          </Button>
        </Tip>
        <Tip label="Look again">
          <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Look again" disabled={files.isFetching} onClick={() => void files.refetch()}>
            <RefreshCw className={cn(files.isFetching && "animate-spin")} />
          </Button>
        </Tip>
        <Tip label="Close the files">
          <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Close the files" onClick={onClose}>
            <X />
          </Button>
        </Tip>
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
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {tree && tree.children.length > 0 ? (
              <ul role="tree" aria-label="Files under /workspace" aria-multiselectable>
                {rows(tree, 0)}
              </ul>
            ) : (
              <p className="px-2 py-1 text-xs text-muted-foreground">{view === "changed" ? "Nothing is new, changed or removed since the start." : "/workspace is empty."}</p>
            )}
            {files.data.more && <p className="mt-2 px-2 text-xs text-muted-foreground">There are more files than the list shows. Download all has every one.</p>}
          </div>
          {download.isError && (
            <p role="alert" className="border-t px-3 py-1.5 text-xs text-destructive">
              {errorMessage(download.error)}
            </p>
          )}
          {result && <HomeLine result={result} onClose={() => setResult(undefined)} />}
          <footer className="flex gap-1.5 border-t px-2 py-1.5">
            {ticked.length === 1 ? (
              <Button asChild variant="outline" size="xs" className="flex-1">
                <a href={api.terminalFileAddress(terminal.id, ticked[0] as string)} download aria-label="Download the 1 ticked">
                  <Download />
                  Download <span className="tabular-nums text-muted-foreground">1</span>
                </a>
              </Button>
            ) : (
              <Button variant="outline" size="xs" className="flex-1" disabled={ticked.length === 0 || download.isPending} title={ticked.length === 0 ? "Tick files first" : undefined} aria-label={ticked.length === 0 ? undefined : `Download the ${ticked.length} ticked`} onClick={() => download.mutate(ticked)}>
                {download.isPending ? <Loader2 className="animate-spin" /> : <Download />}
                Download {ticked.length > 0 && <span className="tabular-nums text-muted-foreground">{ticked.length}</span>}
              </Button>
            )}
            {/* Where a download of ticked files goes, once their list is kept. */}
            <a ref={link} download hidden aria-hidden tabIndex={-1} />
            <Button size="xs" className="flex-1" disabled={goesHome.length === 0} title={noHome ?? (ticked.length === 0 ? "Tick files first" : undefined)} onClick={() => setHome(true)}>
              <Upload />
              Update originals
            </Button>
          </footer>
          {home && (
            <HomeDialog
              terminal={terminal}
              paths={goesHome}
              onOpenChange={setHome}
              onDone={(done) => {
                setResult(done);
                setHome(false);
              }}
            />
          )}
        </>
      )}
    </aside>
  );
}
