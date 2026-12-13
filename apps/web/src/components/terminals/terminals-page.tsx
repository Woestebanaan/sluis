/**
 * The Terminals page (PLAN.md M31): the terminals I started, the running ones first, the one
 * that's selected beside them, and its files to download. A terminal is a shell in a
 * short-lived container on a Kubernetes cluster, started for a task.
 *
 * A PROTOTYPE, to look at: the terminals are sample.ts's, the screen is drawn text, and no
 * button starts, stops or removes anything. M31 is planned and nothing of it is built.
 */
import { cn } from "cn";
import { Bell, Download, FileText, Files, Plus, Server, Square, SquareTerminal, Trash2, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NewTerminalDialog } from "@/components/terminals/new-terminal-dialog";
import { SAMPLE_CLUSTERS, SAMPLE_FILES, SAMPLE_TERMINALS, type SampleTerminal, type TerminalState } from "@/components/terminals/sample";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FocusLink } from "@/lib/details";

const STATE_WORDS: Record<TerminalState, string> = { running: "Running", "wants-me": "Rang its bell", ended: "Ended" };

/** The dot before a terminal: green while it runs, amber once it rang its bell, grey when its program ended. */
function StateDot({ state }: { state: TerminalState }) {
  return (
    <span
      role="img"
      aria-label={STATE_WORDS[state]}
      className={cn("size-2 shrink-0 rounded-full", state === "running" && "bg-emerald-500", state === "wants-me" && "bg-amber-500", state === "ended" && "bg-muted-foreground/40")}
    />
  );
}

/** What a terminal is called: its item in its tool's style, or what started in it. */
function TerminalName({ terminal }: { terminal: SampleTerminal }) {
  if (!terminal.item) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <SquareTerminal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{terminal.profile}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <TypeIcon system={terminal.item.system} type={terminal.item.type} kind={terminal.item.kind} className="shrink-0" />
      <span className="shrink-0 font-mono text-xs text-muted-foreground">{terminal.item.shown}</span>
      <span className="truncate">{terminal.item.title}</span>
    </span>
  );
}

function TerminalRow({ terminal, selected, onSelect }: { terminal: SampleTerminal; selected: boolean; onSelect: () => void }) {
  const ended = terminal.state === "ended";
  return (
    <li>
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
        className={cn(
          "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          selected && "bg-accent",
          ended && "text-muted-foreground",
        )}
      >
        <span className="flex items-center gap-2">
          <StateDot state={terminal.state} />
          <span className="min-w-0 flex-1">
            <TerminalName terminal={terminal} />
          </span>
          {terminal.state === "wants-me" && <Bell className="size-3.5 shrink-0 text-amber-600" aria-hidden />}
        </span>
        <span className="truncate pl-4 text-xs text-muted-foreground">
          {(ended ? [terminal.profile, `exit ${terminal.exitCode ?? 0}`, terminal.age] : [terminal.item ? terminal.profile : null, terminal.cluster, terminal.age]).filter(Boolean).join(" · ")}
        </span>
      </button>
    </li>
  );
}

function Group({ title, terminals, selected, onSelect }: { title: string; terminals: SampleTerminal[]; selected: string; onSelect: (id: string) => void }) {
  if (terminals.length === 0) return null;
  return (
    <section className="flex flex-col gap-1">
      <h2 className="px-2 text-xs font-medium text-muted-foreground">
        {title} <span className="tabular-nums">{terminals.length}</span>
      </h2>
      <ul className="flex flex-col gap-0.5">
        {terminals.map((terminal) => (
          <TerminalRow key={terminal.id} terminal={terminal} selected={terminal.id === selected} onSelect={() => onSelect(terminal.id)} />
        ))}
      </ul>
    </section>
  );
}

function BarButton({ label, icon: Icon, destructive = false, pressed, onClick }: { label: string; icon: LucideIcon; destructive?: boolean; pressed?: boolean; onClick?: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={pressed ? "secondary" : "ghost"} size="icon-sm" aria-label={label} aria-pressed={pressed} onClick={onClick} className={cn(!pressed && "text-muted-foreground", destructive && "hover:text-destructive")}>
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** The line over a terminal: what it's for, where it runs, and what I can do with it. */
function TerminalBar({ terminal, files, onFiles }: { terminal: SampleTerminal; files: boolean; onFiles: () => void }) {
  return (
    <header className="flex items-center gap-3 border-b px-3 py-1.5 text-sm">
      <StateDot state={terminal.state} />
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
        {terminal.item && <span>{terminal.profile}</span>}
        <span className="flex items-center gap-1">
          <Server className="size-3.5" aria-hidden />
          {terminal.cluster}
        </span>
      </span>
      <div className="flex shrink-0 items-center">
        {terminal.item && <BarButton label="Show the task it was given" icon={FileText} />}
        <BarButton label="Files" icon={Files} pressed={files} onClick={onFiles} />
        {terminal.state !== "ended" && <BarButton label="Stop" icon={Square} />}
        <BarButton label="Remove, with its container and its files" icon={Trash2} destructive />
      </div>
    </header>
  );
}

const DIM = "text-[#7d8590]";
const GREEN = "text-[#56d364]";
const BLUE = "text-[#79c0ff]";
const AMBER = "text-[#e3b341]";

/** One line of the drawn screen; an empty one keeps its height. */
function Line({ children }: { children?: ReactNode }) {
  return <div className="min-h-[1.45em] whitespace-pre">{children}</div>;
}

function Prompt({ host, children }: { host: string; children?: ReactNode }) {
  return (
    <Line>
      <span className={GREEN}>dev@{host}</span>:<span className={BLUE}>/workspace</span>$ {children}
    </Line>
  );
}

/** The first lines of every terminal, which sluis writes itself: what it was given. */
function Given({ terminal }: { terminal: SampleTerminal }) {
  return (
    <>
      {terminal.item && (
        <Line>
          <span className={DIM}>task   </span> /sluis/task.md <span className={DIM}> {terminal.item.shown}, its parent, 2 links and 4 comments</span>
        </Line>
      )}
      <Line>
        <span className={DIM}>files  </span> /workspace <span className={DIM}> {terminal.copies ? `${terminal.copies.files} copied from ${terminal.copies.from}` : "empty"}</span>
      </Line>
      <Line>
        <span className={DIM}>secrets</span> {terminal.secrets.length > 0 ? terminal.secrets.join(", ") : <span className={DIM}>none</span>}
      </Line>
      <Line>
        <span className={DIM}>network</span> {terminal.network}
      </Line>
      <Line>
        <span className={DIM}>image  </span> {terminal.image} <span className={DIM}> on {terminal.cluster}</span>
      </Line>
      <Line />
    </>
  );
}

/** What each sample terminal shows. Drawn text: the real one is xterm.js on the container's own output. */
function Screen({ terminal }: { terminal: SampleTerminal }) {
  const host = terminal.item ? terminal.item.shown.replace("#", "ado-").toLowerCase() : "shell";
  if (terminal.id === "t-18") {
    return (
      <>
        <Given terminal={terminal} />
        <Prompt host={host}>claude &quot;Read /sluis/task.md and start on it&quot;</Prompt>
        <Line />
        <Line>
          <span className={GREEN}>●</span> I&apos;ll read the task first.
        </Line>
        <Line>
          <span className={DIM}> Read /sluis/task.md (58 lines)</span>
        </Line>
        <Line>
          <span className={GREEN}>●</span> The coupon check compares the code and never its end date. Looking for where it&apos;s validated.
        </Line>
        <Line>
          <span className={DIM}> Search &quot;validateCoupon&quot; (3 files)</span>
        </Line>
        <Line>
          <span className={DIM}> Read src/checkout/coupons.ts</span>
        </Line>
        <Line>
          <span className={GREEN}>●</span> validateCoupon() returns before it looks at expiresAt. Fixing that and adding a test.
        </Line>
        <Line>
          <span className={DIM}> Edit src/checkout/coupons.ts </span>
          <span className={GREEN}>+9</span> <span className="text-[#f85149]">-2</span>
        </Line>
        <Line>
          <span className={DIM}> Edit src/checkout/coupons.test.ts </span>
          <span className={GREEN}>+21</span>
        </Line>
        <Line>
          <span className={DIM}> Run pnpm test coupons</span>
        </Line>
        <Line>
          <span className={GREEN}> ✓ 15 passed</span>
        </Line>
        <Line />
        <Line>
          <span className={AMBER}>Commit this on a new branch, shop-18-expired-coupons?</span>
        </Line>
        <Line>
          <span className={BLUE}>❯ 1. Yes</span>
        </Line>
        <Line> 2. Show me the diff first</Line>
        <Line> 3. No</Line>
        <Line>
          <span className="inline-block h-[1.1em] w-[0.6em] translate-y-[0.2em] bg-[#e6edf3]" />
        </Line>
      </>
    );
  }
  return (
    <>
      <Given terminal={terminal} />
      <Prompt host={host}>{terminal.state === "ended" ? "exit" : <span className="inline-block h-[1.1em] w-[0.6em] translate-y-[0.2em] bg-[#e6edf3]" />}</Prompt>
      {terminal.state === "ended" && (
        <Line>
          <span className={DIM}>Ended with exit code {terminal.exitCode ?? 0}. Its files stay until tomorrow 14:10, or until it&apos;s removed.</span>
        </Line>
      )}
    </>
  );
}

/** What's in the terminal's folder, with what's new or changed since the copies went in, each to download. */
function FilesPanel({ terminal }: { terminal: SampleTerminal }) {
  const files = terminal.copies ? SAMPLE_FILES : [];
  const touched = files.filter((file) => file.mark).length;
  return (
    <aside aria-label="Files" className="flex w-72 shrink-0 flex-col border-l">
      <header className="flex items-center justify-between gap-2 px-3 py-1.5">
        <h2 className="text-sm font-medium">
          Files <span className="font-normal text-muted-foreground">{files.length === 0 ? "none" : `${touched} new or changed`}</span>
        </h2>
        {files.length > 0 && (
          <Button variant="outline" size="xs">
            <Download />
            All
          </Button>
        )}
      </header>
      <ul className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-2 text-sm">
        {files.map((file) => (
          <li key={file.path} className="group flex items-center gap-2 rounded-md px-2 py-1 hover:bg-accent">
            <span className={cn("w-3 shrink-0 text-center font-mono text-xs", file.mark === "new" ? "text-emerald-600" : "text-amber-600")} aria-hidden>
              {file.mark === "new" ? "+" : file.mark === "changed" ? "~" : ""}
            </span>
            <span className={cn("min-w-0 flex-1 truncate font-mono text-xs", !file.mark && "text-muted-foreground")} title={file.path}>
              {file.path}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{file.size}</span>
            <Button variant="ghost" size="icon-xs" aria-label={`Download ${file.path}`} className="shrink-0 text-muted-foreground">
              <Download />
            </Button>
          </li>
        ))}
      </ul>
      <footer className="border-t px-3 py-1.5 text-xs text-muted-foreground">Copies. Nothing here changes {terminal.copies?.from ?? "a folder of yours"}.</footer>
    </aside>
  );
}

export function TerminalsPage() {
  const [selected, setSelected] = useState(SAMPLE_TERMINALS[0]!.id);
  const [starting, setStarting] = useState(false);
  const [files, setFiles] = useState(false);
  const terminal = SAMPLE_TERMINALS.find((one) => one.id === selected) ?? SAMPLE_TERMINALS[0]!;
  const running = SAMPLE_TERMINALS.filter((one) => one.state !== "ended");
  const ended = SAMPLE_TERMINALS.filter((one) => one.state === "ended");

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
          <Group title="Running" terminals={running} selected={selected} onSelect={setSelected} />
          <Group title="Ended" terminals={ended} selected={selected} onSelect={setSelected} />
        </div>
        {/* Where they run: the clusters of the settings, each with whether it answers. */}
        <footer className="flex flex-col gap-0.5 border-t px-3 py-1.5 text-xs text-muted-foreground">
          {SAMPLE_CLUSTERS.map((cluster) => (
            <span key={cluster.name} className="flex items-center gap-1.5">
              <span role="img" aria-label={cluster.answers ? "Answers" : "Doesn't answer"} className={cn("size-1.5 rounded-full", cluster.answers ? "bg-emerald-500" : "bg-destructive")} />
              {cluster.name} <span className="text-muted-foreground/70">{cluster.namespace}</span>
            </span>
          ))}
        </footer>
      </aside>
      <section aria-label={terminal.item ? `${terminal.item.shown} ${terminal.item.title}` : terminal.profile} className="flex min-w-0 flex-1 flex-col">
        <TerminalBar terminal={terminal} files={files} onFiles={() => setFiles((open) => !open)} />
        <div className="flex min-h-0 flex-1">
          {/* Dark in both themes, as a terminal is. */}
          <div data-testid="terminal-screen" className="min-h-0 min-w-0 flex-1 overflow-auto bg-[#0d1117] px-3 py-2 font-mono text-[13px] leading-[1.45] text-[#e6edf3]">
            <Screen terminal={terminal} />
          </div>
          {files && <FilesPanel terminal={terminal} />}
        </div>
      </section>
      <NewTerminalDialog open={starting} onOpenChange={setStarting} />
    </div>
  );
}
