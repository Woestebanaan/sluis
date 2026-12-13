/**
 * New terminal (PLAN.md M31): what a terminal is started with, shown whole before it starts.
 * The task, what starts in it, where it runs, the secrets that go in (the ones I added, and no
 * other: listed is added) and the network. Start is my click, and nothing starts before it
 * (CLAUDE.md, hard rule 9).
 *
 * A secret is here by its name only. One of the kind's can be left out of this start, and one
 * can be added to this start alone; neither changes the kind in Settings.
 */
import { TERMINAL_NETWORK_WORDS, type TerminalItem, type TerminalSecret } from "@planner/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileText, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useSecrets, useSetting, useTerminalClusters } from "@/lib/queries";

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5rem_1fr] items-start gap-x-3 gap-y-1">
      <Label htmlFor={htmlFor} className="pt-2 text-muted-foreground">
        {label}
      </Label>
      <div className="flex min-w-0 flex-col gap-1">{children}</div>
    </div>
  );
}

const settingsLink = "rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";
const amber = "text-xs text-amber-700 dark:text-amber-400";

/** The task's file as the terminal would get it, to read before starting. */
function TaskText({ itemId }: { itemId: string }) {
  const task = useQuery({ queryKey: ["terminals", "task-of", itemId], queryFn: () => api.taskOf(itemId), staleTime: 0 });
  if (task.isPending) return <p className="text-xs text-muted-foreground">Reading the item…</p>;
  if (task.isError) return <p className={amber}>{errorMessage(task.error)}</p>;
  return (
    <>
      {task.data.cut.map((line) => (
        <p key={line} className={amber}>
          {line}
        </p>
      ))}
      <pre aria-label="The task's file" tabIndex={0} className="max-h-56 overflow-auto rounded-md border bg-muted/40 px-3 py-2 text-xs whitespace-pre-wrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {task.data.text}
      </pre>
    </>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The item the terminal is for: its task. Without one, the terminal has no task's file. */
  item?: TerminalItem;
  /** An item was asked for and is still being read: nothing starts without it meanwhile. */
  itemPending?: boolean;
  /** Runs once the cluster took the start, with the new terminal's id. */
  onStarted: (id: string) => void;
}

export function NewTerminalDialog({ open, onOpenChange, item, itemPending = false, onStarted }: Props) {
  const kinds = useSetting("terminals.profiles").value;
  const clusters = useTerminalClusters().data;
  const saved = useSecrets().data?.secrets ?? [];
  /** The clusters I switched on that sluis reaches, as the settings page lists them. */
  const places = useMemo(() => (clusters?.contexts ?? []).filter((row) => row.enabled && !row.moved && !row.cant), [clusters]);

  const [kindName, setKindName] = useState<string>();
  const [context, setContext] = useState<string>();
  const [without, setWithout] = useState<string[]>([]);
  const [added, setAdded] = useState<TerminalSecret[]>([]);
  const [as, setAs] = useState("");
  const [secret, setSecret] = useState("");
  const [showTask, setShowTask] = useState(false);

  const kind = kinds.find((one) => one.name === kindName) ?? kinds[0];
  const place = places.find((row) => row.name === context) ?? places.find((row) => row.state === "ready") ?? places[0];
  const start = useMutation({
    mutationFn: api.startTerminal,
    onSuccess: (terminal) => {
      onOpenChange(false);
      onStarted(terminal.id);
    },
  });
  const { reset } = start;
  // Each opening starts from the kind's own: what was left out or added last time was for that start alone.
  useEffect(() => {
    if (!open) return;
    setWithout([]);
    setAdded([]);
    setAs("");
    setSecret("");
    setShowTask(false);
    reset();
  }, [open, reset]);

  const secrets = kind ? [...kind.secrets.filter((one) => !without.includes(one.as)), ...added] : [];
  const leaveOut = (one: TerminalSecret) => {
    if (added.some((other) => other.as === one.as)) setAdded((before) => before.filter((other) => other.as !== one.as));
    else setWithout((before) => [...before, one.as]);
  };
  const add = () => {
    const next = { as: as.trim(), secret: secret.trim() };
    if (!next.as || !next.secret || secrets.some((one) => one.as === next.as)) return;
    setAdded((before) => [...before, next]);
    setAs("");
    setSecret("");
  };
  const ready = place?.state === "ready";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New terminal</DialogTitle>
          <DialogDescription>A short-lived container. It gets what&apos;s below, and nothing else of sluis.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <Row label="Task">
            {item ? (
              <>
                <div className="flex items-center gap-1.5 rounded-md border px-3 py-2 text-sm">
                  <TypeIcon system={item.system} type={item.type} kind={item.kind} className="shrink-0" />
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.displayId}</span>
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <Button type="button" variant="ghost" size="xs" className="shrink-0 text-muted-foreground" aria-expanded={showTask} onClick={() => setShowTask((shown) => !shown)}>
                    <FileText />
                    {showTask ? "Hide" : "Show"}
                  </Button>
                </div>
                {showTask ? <TaskText itemId={item.id} /> : <p className="text-xs text-muted-foreground">As /sluis/task.md: the item, its parents, children, links and last comments.</p>}
              </>
            ) : (
              <p className="pt-2 text-sm text-muted-foreground">{itemPending ? "Reading the item…" : "None. Open a terminal from an item to give it that item as its task."}</p>
            )}
          </Row>
          <Row label="Start" htmlFor="terminal-kind">
            {kind ? (
              <>
                <Select value={kind.name} onValueChange={(name) => (setKindName(name), setWithout([]))}>
                  <SelectTrigger id="terminal-kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kinds.map((one) => (
                      <SelectItem key={one.name} value={one.name}>
                        {one.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="truncate font-mono text-xs text-muted-foreground" title={kind.command}>
                  {kind.command}
                </p>
                <p className="truncate text-xs text-muted-foreground">in {kind.image}</p>
              </>
            ) : (
              <p className="pt-2 text-sm text-muted-foreground">
                No kind of terminal yet. Add one in{" "}
                <Link to="/settings" search={{ section: "terminals" }} className={settingsLink}>
                  Settings, under Terminals
                </Link>
                .
              </p>
            )}
          </Row>
          <Row label="Where" htmlFor="terminal-place">
            {place ? (
              <>
                <Select value={place.name} onValueChange={setContext}>
                  <SelectTrigger id="terminal-place" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {places.map((row) => (
                      <SelectItem key={row.name} value={row.name}>
                        {row.name} <span className="text-muted-foreground">{row.namespace}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {!ready && <p className={amber}>{place.said ?? (place.state === "notReady" ? `Its namespace ${place.namespace} isn't made ready for terminals.` : "It doesn't answer right now.")}</p>}
              </>
            ) : (
              <p className="pt-2 text-sm text-muted-foreground">
                No cluster is switched on. Switch one on in{" "}
                <Link to="/settings" search={{ section: "terminals" }} className={settingsLink}>
                  Settings, under Terminals
                </Link>
                .
              </p>
            )}
          </Row>
          <Row label="Secrets">
            {/* Listed is added, with no switch beside it: what isn't here isn't in the container. */}
            {secrets.length === 0 && <p className="pt-2 text-sm text-muted-foreground">None</p>}
            {secrets.map((one) => {
              const known = saved.find((entry) => entry.name === one.secret && entry.saved);
              return (
                <div key={one.as} className="flex flex-col first:pt-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{one.as}</span>
                    <span className="text-xs text-muted-foreground">from {one.secret}</span>
                    <Button type="button" variant="ghost" size="icon-xs" className="ml-auto text-muted-foreground" aria-label={`Leave ${one.as} out of this terminal`} onClick={() => leaveOut(one)}>
                      <X />
                    </Button>
                  </div>
                  {!known ? (
                    <p className={amber}>No secret is saved as {one.secret}. Save it under Secrets in Settings, or leave it out.</p>
                  ) : (
                    known.use === "write" && <p className={amber}>Saved for changing: a program in the terminal can do with it whatever it allows, without asking you.</p>
                  )}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Input aria-label="A secret's name in the container" value={as} placeholder="NAME_IN_THE_CONTAINER" autoComplete="off" spellCheck={false} className="h-8 w-44 font-mono md:text-xs" onChange={(event) => setAs(event.target.value)} onKeyDown={(event) => event.key === "Enter" && add()} />
              <span className="text-xs text-muted-foreground">from</span>
              <Input aria-label="The secret to add to this terminal" list="secrets-for-a-start" value={secret} placeholder="its name under Secrets" autoComplete="off" spellCheck={false} className="h-8 w-40 md:text-sm" onChange={(event) => setSecret(event.target.value)} onKeyDown={(event) => event.key === "Enter" && add()} />
              <datalist id="secrets-for-a-start">
                {saved.map((entry) => (
                  <option key={entry.name} value={entry.name} />
                ))}
              </datalist>
              <Button type="button" variant="outline" size="xs" disabled={!as.trim() || !secret.trim()} onClick={add}>
                Add
              </Button>
            </div>
          </Row>
          {kind && (
            <Row label="Network">
              <p className="pt-2 text-sm">{TERMINAL_NETWORK_WORDS[kind.network].label}</p>
              <p className="text-xs text-muted-foreground">{TERMINAL_NETWORK_WORDS[kind.network].description}</p>
              {kind.network === "internet" && secrets.length > 0 && <p className={amber}>What&apos;s in the container can leave it: its secrets are in reach of the internet.</p>}
            </Row>
          )}
        </div>
        {start.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(start.error)}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!kind || !place || itemPending || start.isPending}
            onClick={() => kind && place && start.mutate({ kind: kind.name, context: place.name, ...(item ? { itemId: item.id } : {}), without: without.filter((name) => kind.secrets.some((one) => one.as === name)), secrets: added })}
          >
            {start.isPending && <Loader2 className="animate-spin" />}
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
