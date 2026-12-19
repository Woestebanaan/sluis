/**
 * The Terminals page (PLAN.md M31): the terminals I started, the ones that still run first,
 * and the selected one beside them. A terminal is a shell in a short-lived container on a
 * Kubernetes cluster, started for a task. The selected one is in the address.
 *
 * Every button here is my own click: New terminal's Start, and the list's Stop and Remove, which
 * show on the selected row and on a row the pointer or the focus is on; Remove takes its container off the cluster with the files in
 * it (CLAUDE.md, hard rule 9). While terminals are off the page says so and asks the api
 * nothing.
 */
import { displayId, endWords, inListOrder, TERMINAL_STAGE_WORDS, terminalIsThere, terminalName, terminalNetworkLine, terminalTakesInput, type Terminal, type TerminalItem } from "@planner/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { cn } from "cn";
import { Bell, FileText, FolderOpen, Plus, Server, ShieldCheck, Square, SquareTerminal, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Code } from "@/components/code";
import { FilesPanel } from "@/components/terminals/files-panel";
import { NewTerminalDialog } from "@/components/terminals/new-terminal-dialog";
import { TerminalScreen } from "@/components/terminals/terminal-screen";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { FocusLink } from "@/lib/details";
import { dateTime, errorMessage, timeAgo } from "@/lib/format";
import { queryKeys, useItem, useTerminalClusters, useTerminalProposal, useTerminals, useTerminalsOn } from "@/lib/queries";

const settingsLink = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Keeps "3 min ago" honest. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** A terminal's state in a word, as its dot says it. */
function stateWord(terminal: Terminal): string {
  if (terminal.wantsMe) return "Wants you";
  return { starting: "Starting", running: "Running", ended: "Ended", failed: "Failed", gone: "Gone" }[terminal.state];
}

/** The dot before a terminal: green while it runs, amber once it wants me, red when it failed, grey when it's over. */
function StateDot({ terminal }: { terminal: Terminal }) {
  return (
    <span
      role="img"
      aria-label={stateWord(terminal)}
      className={cn(
        "size-2 shrink-0 rounded-full",
        terminal.wantsMe
          ? "bg-amber-500"
          : {
              starting: "animate-pulse bg-sky-500",
              running: "bg-emerald-500",
              ended: "bg-muted-foreground/40",
              failed: "bg-destructive",
              gone: "border border-muted-foreground/50",
            }[terminal.state],
      )}
    />
  );
}

/** What a terminal is called: its item in its tool's style, or what started in it. */
function TerminalName({ terminal }: { terminal: Terminal }) {
  if (!terminal.item) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <SquareTerminal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{terminal.kind}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <TypeIcon system={terminal.item.system} type={terminal.item.type} kind={terminal.item.kind} className="shrink-0" />
      <span className="shrink-0 font-mono text-xs text-muted-foreground">{terminal.item.displayId}</span>
      <span className="truncate">{terminal.item.title}</span>
    </span>
  );
}

/** The line under a terminal's name in the list. */
function underName(terminal: Terminal, now: number): string {
  const ago = timeAgo(terminal.endedAt ?? terminal.goneAt ?? terminal.startedAt, now);
  if (terminal.state === "starting") return terminal.stage ? TERMINAL_STAGE_WORDS[terminal.stage] : "Starting";
  if (terminal.state === "running") return [terminal.item ? terminal.kind : null, terminal.context, ago].filter(Boolean).join(" · ");
  if (terminal.state === "ended") return [terminal.item ? terminal.kind : null, endWords(terminal), ago].filter(Boolean).join(" · ");
  if (terminal.state === "failed") return `Didn't start · ${ago}`;
  return `Gone from ${terminal.context} · ${ago}`;
}

/**
 * The button a row shows while it's the selected one, the pointer is on it, or the focus is in
 * it: Stop while its program runs, and Remove otherwise (a start that hasn't come up has no
 * program to stop, so Remove is what ends it). Beside the row's link, not in it: a button can't
 * sit in a link.
 */
function RowButton({ terminal, selected, onRemove }: { terminal: Terminal; selected: boolean; onRemove: () => void }) {
  const client = useQueryClient();
  const stop = useMutation({ mutationFn: () => api.stopTerminal(terminal.id), onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.terminals }) });
  const stops = terminal.state === "running" && !terminal.stopped;
  const label = stops ? "Stop its program" : terminalIsThere(terminal.state) ? "Remove, with its container and its files" : "Take off the list";
  const Icon = stops ? Square : Trash2;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            disabled={stop.isPending}
            onClick={() => (stops ? stop.mutate() : onRemove())}
            className={cn(
              "absolute top-1 right-1 text-muted-foreground hover:bg-foreground/10",
              !selected && "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100",
              stops ? "hover:text-foreground" : "hover:text-destructive",
            )}
          >
            <Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{label}</TooltipContent>
      </Tooltip>
      {stop.isError && (
        <p role="alert" className="px-2 pt-0.5 pl-6 text-xs text-destructive">
          {errorMessage(stop.error)}
        </p>
      )}
    </>
  );
}

function TerminalRow({ terminal, selected, now, onRemove }: { terminal: Terminal; selected: boolean; now: number; onRemove: () => void }) {
  const over = terminal.state !== "starting" && terminal.state !== "running";
  return (
    <li className="group/row relative">
      <Link
        to="/terminals"
        search={(before) => ({ ...before, terminal: terminal.id })}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-sm outline-none group-hover/row:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          selected && "bg-accent",
          over && !terminal.wantsMe && "text-muted-foreground",
        )}
      >
        {/* Room for the row's button while it shows, so the name ends before it. */}
        <span className={cn("flex items-center gap-2", selected ? "pr-6" : "group-focus-within/row:pr-6 group-hover/row:pr-6")}>
          <StateDot terminal={terminal} />
          <span className="min-w-0 flex-1">
            <TerminalName terminal={terminal} />
          </span>
          {terminal.wantsMe && <Bell className="size-3.5 shrink-0 text-amber-600" aria-hidden />}
        </span>
        <span className="truncate pl-4 text-xs text-muted-foreground">{underName(terminal, now)}</span>
      </Link>
      <RowButton terminal={terminal} selected={selected} onRemove={onRemove} />
    </li>
  );
}

function Group({ title, terminals, selected, now, onRemove }: { title: string; terminals: Terminal[]; selected: string | undefined; now: number; onRemove: (terminal: Terminal) => void }) {
  if (terminals.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">
        {title} <span className="tabular-nums">{terminals.length}</span>
      </h2>
      <ul className="flex flex-col gap-0.5">
        {terminals.map((terminal) => (
          <TerminalRow key={terminal.id} terminal={terminal} selected={terminal.id === selected} now={now} onRemove={() => onRemove(terminal)} />
        ))}
      </ul>
    </section>
  );
}

function BarButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} className="text-muted-foreground">
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** The task's file as the terminal got it. */
function TaskDialog({ terminal, open, onOpenChange }: { terminal: Terminal; open: boolean; onOpenChange: (open: boolean) => void }) {
  const task = useQuery({ queryKey: [...queryKeys.terminals, "task", terminal.id], queryFn: () => api.terminalTask(terminal.id), enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>The task it was given</DialogTitle>
          <DialogDescription>/sluis/task.md, as sluis wrote it when the terminal started. The item may have changed since.</DialogDescription>
        </DialogHeader>
        {task.isPending && <p className="text-sm text-muted-foreground">Reading…</p>}
        {task.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(task.error)}
          </p>
        )}
        {task.data && (
          <>
            {task.data.cut.map((line) => (
              <p key={line} className="text-xs text-amber-700 dark:text-amber-400">
                {line}
              </p>
            ))}
            <Code code={task.data.text} language="markdown" label="The task's file" wrap className="max-h-[60vh]" />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Remove, behind a yes: its container goes from the cluster with every file in it. */
function RemoveDialog({ terminal, open, onOpenChange, onRemoved }: { terminal: Terminal; open: boolean; onOpenChange: (open: boolean) => void; onRemoved: () => void }) {
  const client = useQueryClient();
  const there = terminalIsThere(terminal.state);
  const remove = useMutation({
    mutationFn: (forget: boolean) => api.removeTerminal(terminal.id, forget),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.terminals });
      onOpenChange(false);
      onRemoved();
    },
  });
  const { reset } = remove;
  useEffect(() => {
    if (open) reset();
  }, [open, reset]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {terminalName(terminal)}?</DialogTitle>
          <DialogDescription>
            {there ? `Its container goes from ${terminal.context}, with every file in it. This can't be undone.` : `Its container is already gone from ${terminal.context}. This takes it off the list.`}
          </DialogDescription>
        </DialogHeader>
        {remove.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(remove.error)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Keep it
          </Button>
          {/* Its cluster didn't take the removal: the list alone, then, which is all sluis can change. */}
          {remove.isError && there && (
            <Button type="button" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(true)}>
              Take it off the list alone
            </Button>
          )}
          <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(false)}>
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The line over a terminal: what it's for, where it runs, its task and its files. Stop and Remove are on its row in the list. */
function TerminalBar({ terminal, onFiles }: { terminal: Terminal; onFiles: () => void }) {
  const [task, setTask] = useState(false);
  return (
    <>
      <header className="flex items-center gap-3 border-b px-3 py-1.5 text-sm">
        <StateDot terminal={terminal} />
        <div className="min-w-0 flex-1">
          {terminal.item ? (
            <FocusLink id={terminal.item.id} className="flex min-w-0 rounded-sm outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <TerminalName terminal={terminal} />
            </FocusLink>
          ) : (
            <TerminalName terminal={terminal} />
          )}
        </div>
        <span className="hidden shrink-0 items-center gap-3 text-xs text-muted-foreground xl:flex">
          {terminal.item && <span>{terminal.kind}</span>}
          <span className="flex items-center gap-1">
            <Server className="size-3.5" aria-hidden />
            {terminal.context}
          </span>
        </span>
        <div className="flex shrink-0 items-center">
          {terminal.hasTask && <BarButton label="Show the task it was given" icon={FileText} onClick={() => setTask(true)} />}
          {terminalIsThere(terminal.state) && terminal.state !== "starting" && <BarButton label="Its files" icon={FolderOpen} onClick={onFiles} />}
        </div>
      </header>
      <TaskDialog terminal={terminal} open={task} onOpenChange={setTask} />
    </>
  );
}

/** What's to say about a terminal that its screen doesn't: whether it's kept off the internet, where its start is and how it ended. */
function StateLines({ terminal }: { terminal: Terminal }) {
  const clusters = useTerminalClusters();
  const lines: { text: string; tone: "plain" | "green" | "amber" | "red" }[] = [];
  const cluster = clusters.data?.contexts.find((one) => one.name === terminal.context && one.enabled && !one.moved);
  const network = terminalIsThere(terminal.state) && terminal.state !== "failed" ? terminalNetworkLine(terminal, cluster?.network?.held) : undefined;
  if (network) lines.push({ text: network.text, tone: network.held ? "green" : "amber" });
  if (terminal.state === "starting") lines.push({ text: `${terminal.stage ? TERMINAL_STAGE_WORDS[terminal.stage] : "Starting"}…${terminal.said ? ` ${terminal.said}` : ""}`, tone: "plain" });
  if (terminal.state === "failed") lines.push({ text: terminal.said ?? "It didn't start, and the cluster didn't say why.", tone: "red" });
  // What the guard on its memory ended, while it runs and once it ended.
  if ((terminal.state === "running" || terminal.state === "ended") && terminal.said) lines.push({ text: terminal.said, tone: "amber" });
  if (terminal.state === "ended") {
    const count = terminal.secrets.length + (terminal.fileSecrets?.length ?? 0);
    const secrets = count > 0 ? ` Its ${count === 1 ? "secret stays" : "secrets stay"} in it until then; Remove takes ${count === 1 ? "it" : "them"} away now.` : "";
    lines.push({ text: `${endWords(terminal)}.${terminal.removedAfter ? ` ${terminal.context} removes its container ${dateTime(terminal.removedAfter)}.${secrets}` : ""}`, tone: "plain" });
  }
  if (terminal.state === "gone") lines.push({ text: `${terminal.said ? `${terminal.said} ` : ""}Its container is gone from ${terminal.context}, with what was in it.`, tone: terminal.said ? "amber" : "plain" });
  if (lines.length === 0) return null;
  return (
    <div className="flex flex-col border-b text-xs">
      {lines.map((line) => (
        <p key={line.text} role={line.tone === "red" ? "alert" : "status"} className={cn("flex items-start gap-1.5 px-3 py-1.5 wrap-anywhere", line.tone === "plain" && "text-muted-foreground", line.tone === "green" && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300", line.tone === "amber" && "bg-amber-500/10 text-amber-800 dark:text-amber-300", line.tone === "red" && "bg-destructive/5 text-destructive")}>
          {line.tone === "green" && <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" />}
          {line.text}
        </p>
      ))}
    </div>
  );
}

/** Says I've seen a terminal that wanted me, once it's the selected one in a window that's in front. */
function useSeen(terminal: Terminal | undefined) {
  const client = useQueryClient();
  const id = terminal?.id;
  const wantsMe = terminal?.wantsMe ?? false;
  useEffect(() => {
    if (!id || !wantsMe) return;
    const see = () => {
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      void api
        .terminalSeen(id)
        .then(() => client.invalidateQueries({ queryKey: queryKeys.terminals }))
        .catch(() => undefined);
    };
    see();
    window.addEventListener("focus", see);
    return () => window.removeEventListener("focus", see);
  }, [id, wantsMe, client]);
}

/** Where terminals run: the clusters I switched on, each with whether it answers. */
function Clusters() {
  const contexts = (useTerminalClusters().data?.contexts ?? []).filter((row) => row.enabled);
  if (contexts.length === 0) return null;
  return (
    <footer className="flex flex-col gap-0.5 border-t px-3 py-1.5 text-xs text-muted-foreground">
      {contexts.map((row) => {
        const words = row.moved ? "Not used: its address changed" : row.state === "ready" ? "Answers" : row.state === "notReady" ? "Not made ready" : "Doesn't answer";
        return (
          <span key={row.name} className="flex items-center gap-1.5" title={row.said}>
            <span role="img" aria-label={words} className={cn("size-1.5 rounded-full", row.state === "ready" && !row.moved ? "bg-emerald-500" : row.state === "notReady" ? "bg-amber-500" : "bg-destructive")} />
            {row.name} <span className="text-muted-foreground/70">{row.state === "ready" && !row.moved ? row.namespace : words.toLowerCase()}</span>
          </span>
        );
      })}
    </footer>
  );
}

/** The item a new terminal is for, as New terminal shows it. */
function useTaskItem(itemId: string | undefined): TerminalItem | undefined {
  const item = useItem(itemId ?? "", { enabled: itemId !== undefined }).data?.item;
  if (!item || item.id !== itemId) return undefined;
  return { id: item.id, displayId: displayId(item), title: item.title, system: item.source.system, type: item.source.type, kind: item.kind };
}

function Message({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">{children}</div>;
}

export function TerminalsPage() {
  const search = useSearch({ from: "/_site/terminals" });
  const navigate = useNavigate();
  const on = useTerminalsOn();
  const list = useTerminals();
  const clusters = useTerminalClusters().data;
  const now = useNow();
  const terminals = inListOrder(list.data?.terminals ?? []);
  const terminal = terminals.find((one) => one.id === search.terminal) ?? terminals[0];
  // Opened from what the chat agent proposed: its item is the task's, and the dialog shows its text.
  const proposal = useTerminalProposal(search.proposal).data;
  const forItem = useTaskItem(search.for);
  const taskItem = search.proposal !== undefined ? (proposal?.id === search.proposal ? proposal.item : undefined) : forItem;
  useSeen(terminal);
  /** Whether the files are open beside the terminal. Before any return, as every hook is. */
  const [filesOpen, setFilesOpen] = useState(false);
  /** The terminal whose Remove was clicked in the list: kept after its dialog closes, so the dialog can close as it opened. */
  const [removing, setRemoving] = useState<{ id: string; open: boolean }>();

  const starting = search.new === true || search.for !== undefined || search.proposal !== undefined;
  const setStarting = (open: boolean) => void navigate({ to: "/terminals", search: (before) => ({ ...before, new: open ? true : undefined, for: undefined, proposal: undefined }), replace: true });
  const select = (id: string | undefined) => void navigate({ to: "/terminals", search: (before) => ({ ...before, terminal: id, new: undefined, for: undefined, proposal: undefined }), replace: true });

  if (on.loaded && !on.value) {
    return (
      <Message>
        <p>
          Terminals are off. Switch a cluster on in{" "}
          <Link to="/settings" search={{ section: "terminals" }} className={settingsLink}>
            Settings, under Terminals
          </Link>
          .
        </p>
      </Message>
    );
  }

  const live = terminals.filter((one) => one.state === "starting" || one.state === "running");
  const over = terminals.filter((one) => one.state !== "starting" && one.state !== "running");
  const anyCluster = clusters === undefined || clusters.contexts.some((row) => row.enabled && !row.moved);
  /** Whether its screen can be drawn: its container is up, as far as sluis knows. */
  const drawn = terminal !== undefined && terminalIsThere(terminal.state) && !(terminal.state === "starting" && (terminal.stage === "waiting" || terminal.stage === "fetching"));
  const toRemove = removing && terminals.find((one) => one.id === removing.id);
  const remove = (one: Terminal) => setRemoving({ id: one.id, open: true });

  return (
    <div className="flex min-h-0 flex-1">
      <aside aria-label="Terminals" className="flex w-72 shrink-0 flex-col border-r">
        <header className="flex items-center justify-between gap-2 px-3 py-2">
          <h1 className="text-sm font-semibold">Terminals</h1>
          <Button variant="outline" size="sm" onClick={() => setStarting(true)}>
            <Plus />
            New terminal
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-1 pb-2">
          <Group title="Running" terminals={live} selected={terminal?.id} now={now} onRemove={remove} />
          <Group title="Ended" terminals={over} selected={terminal?.id} now={now} onRemove={remove} />
          {list.isError && (
            <p role="alert" className="px-2 text-sm text-destructive">
              {errorMessage(list.error)}
            </p>
          )}
        </div>
        <Clusters />
      </aside>
      {terminal ? (
        <section aria-label={terminalName(terminal)} className="flex min-w-0 flex-1 flex-col">
          <TerminalBar terminal={terminal} onFiles={() => setFilesOpen(!filesOpen)} />
          <StateLines terminal={terminal} />
          <div className="flex min-h-0 flex-1">
            {drawn ? (
              <TerminalScreen key={terminal.id} id={terminal.id} takesInput={terminalTakesInput(terminal.state)} waitingWords={terminal.state === "failed" ? "" : "Reaching its container…"} />
            ) : (
              <div className="min-h-0 min-w-0 flex-1 bg-[#0d1117]" />
            )}
            {filesOpen && terminalIsThere(terminal.state) && terminal.state !== "starting" && <FilesPanel key={terminal.id} terminal={terminal} onClose={() => setFilesOpen(false)} />}
          </div>
        </section>
      ) : (
        <Message>
          {!anyCluster ? (
            <p>
              No cluster is switched on. Switch one on in{" "}
              <Link to="/settings" search={{ section: "terminals" }} className={settingsLink}>
                Settings, under Terminals
              </Link>
              .
            </p>
          ) : (
            list.isSuccess && <p>No terminals yet. A terminal is a shell in a short-lived container on your cluster.</p>
          )}
        </Message>
      )}
      <NewTerminalDialog
        open={starting}
        onOpenChange={setStarting}
        {...(taskItem ? { item: taskItem } : {})}
        {...(proposal && proposal.id === search.proposal ? { proposal } : {})}
        itemPending={search.proposal !== undefined ? proposal?.id !== search.proposal : search.for !== undefined && !taskItem}
        onStarted={select}
      />
      {toRemove && (
        <RemoveDialog
          terminal={toRemove}
          open={removing?.open ?? false}
          onOpenChange={(open) => setRemoving({ id: toRemove.id, open })}
          onRemoved={() => {
            if (toRemove.id === terminal?.id) select(undefined);
          }}
        />
      )}
    </div>
  );
}
