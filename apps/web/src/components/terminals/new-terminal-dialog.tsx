/**
 * New terminal (PLAN.md M31): what a terminal is started with, shown whole before it starts.
 * The task, what starts in it, where it runs, the folders whose copies go in (picked here for
 * this start, and listed nowhere in Settings), the secrets that go in (the ones I added, and no
 * other: listed is added) and the network. Start is my click, and nothing starts before it
 * (CLAUDE.md, hard rule 9).
 *
 * The task is a work item, searched for here, or the one it was opened on, which I can change
 * or clear; and Context, my own words, at the top of its task's file, or its task when there's
 * no item (2026-12-18). The kind's config files, its program's own settings, are shown as they
 * are: they're set in Settings › Terminals alone. The network is the kind's to start with, and
 * mine to choose for this start, with names in its list as well as addresses, and a warning
 * when none is listed (2026-12-18). On a cluster that doesn't hold a terminal to its network, a
 * list can't be chosen, and Start waits for the internet (2026-12-18). What the kind needs that the
 * chosen network won't let through, from its config files and the list, is said under it (PLAN.md M33).
 *
 * A folder is picked in the system's own dialog in the app's window (the shell's `pick_folder`),
 * and typed in a browser, which has none; either way it's looked at before it's listed: what goes
 * in, and whether its `.git` holds a sign-in, which goes in only when I say so here. No size is
 * refused: above a GB together Start waits for my yes (2026-12-19).
 *
 * A secret is here by its name only. One of the kind's can be left out of this start, and one
 * can be added to this start alone; neither changes the kind in Settings. The MCP servers sluis
 * passes through are chosen here alone, a kind has none (2026-12-14): sluis's own and each one I
 * added under Settings › AI › MCP servers (M32), each with its tree of tools, off at every start until
 * I tick it, and kept when I choose another kind. sluis's own has none of the tools I switched off
 * there. A server I added that's ticked says how it reaches the program: started in the container
 * by sluis, or reached by sluis at its address.
 *
 * Opened from what the chat agent proposed, it starts from the proposal's kind and shows its
 * text, which goes in as the task's file before the item's. The rest is mine to choose here, as
 * for any start: the agent names no cluster, folder or secret.
 */
import { COPIES_ASK_BYTES, secretsInFiles, type FolderLook, isJsonFile, isThisMachine, kindAddressChecks, kindAddressLabel, MCP_CONFIG_PATH, networkChoosable, networkDescription, networkEntriesOf, networkEntryProblem, networkNotHeldWords, NOTHING_LISTED_WARNING, reachesNothing, START_WORDS_MAX, terminalItemOf, type McpServerView, mcpServersOn, secretsOfTerminalForm, sizeText, terminalFormOf, TERMINAL_NETWORK_WORDS, TERMINAL_NETWORKS, type TerminalItem, type TerminalMcp, type TerminalNetworkKind, type TerminalProposal, type TerminalSecret, withMcpTools } from "@planner/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronsUpDown, FileCog, FileText, Folder, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Code } from "@/components/code";
import { ItemSearch, PICKER_BUTTON } from "@/components/parent-search";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { addedTree, McpTree, sluisTree } from "@/components/terminals/mcp-tree";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useMcpServers, useSecrets, useSetting, useTerminalClusters, useTerminals } from "@/lib/queries";
import { shellInvoke } from "@/lib/shell";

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
      <Code code={task.data.text} language="markdown" label="The task's file" wrap className="max-h-56" />
    </>
  );
}

/** A folder picked for this start: as sluis looked at it, and whether its `.git`'s sign-ins go in. */
interface Picked extends FolderLook {
  withSignIns: boolean;
}

/** Names under /workspace, as the backend gives them: a second `shop` is `shop-2`. */
function namesOf(folders: readonly Pick<FolderLook, "name">[]): string[] {
  const taken = new Set<string>();
  return folders.map(({ name }) => {
    let candidate = name;
    for (let number = 2; taken.has(candidate.toLowerCase()); number++) candidate = `${name}-${number}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** The folders whose copies go in: each looked at by sluis before it's listed, with a way to take it out again. */
function Folders({ picked, onChange, large, onLarge }: { picked: Picked[]; onChange: (next: Picked[]) => void; large: boolean; onLarge: (next: boolean) => void }) {
  const [typed, setTyped] = useState("");
  // The folders of earlier terminals, offered again: my own history, and no setting.
  const before = [...new Set((useTerminals().data?.terminals ?? []).flatMap((terminal) => terminal.folders.map((folder) => folder.path)))];
  const look = useMutation({
    mutationFn: api.lookAtFolder,
    onSuccess: (folder) => {
      if (!picked.some((one) => one.path === folder.path)) onChange([...picked, { ...folder, withSignIns: false }]);
      setTyped("");
    },
  });
  const add = () => typed.trim() && look.mutate(typed.trim());
  // The app's window has the system's dialog; a browser has the typed path.
  const invoke = shellInvoke(window);
  const choose = async () => {
    const picked = await invoke?.("pick_folder");
    if (typeof picked === "string" && picked) look.mutate(picked);
  };
  const again = before.filter((path) => !picked.some((one) => one.path === path)).slice(0, 4);
  const names = namesOf(picked);
  const total = picked.reduce((sum, folder) => sum + folder.bytes, 0);
  return (
    <>
      {picked.length === 0 && <p className="pt-2 text-sm text-muted-foreground">None: /workspace starts empty.</p>}
      {picked.map((folder, index) => (
        <div key={folder.path} className="flex flex-col first:pt-1">
          <div className="flex items-center gap-2 text-sm">
            <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            {/* Cut at its start when it's long, so the folder's own name stays. */}
            <span className="min-w-0 truncate text-left font-mono text-xs" dir="rtl" title={folder.path}>
              <bdi>{folder.path}</bdi>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {folder.files.toLocaleString()} {folder.files === 1 ? "file" : "files"}, {sizeText(folder.bytes)}, to /workspace/{names[index]}
            </span>
            <Button type="button" variant="ghost" size="icon-xs" className="ml-auto text-muted-foreground" aria-label={`Leave ${folder.path} out of this terminal`} onClick={() => onChange(picked.filter((one) => one.path !== folder.path))}>
              <X />
            </Button>
          </div>
          {folder.signIns && (
            <p className={amber}>
              {folder.withSignIns ? "Its .git/config goes in with " : "Its .git/config goes in without "}
              {signInWords(folder.signIns)}.{" "}
              <button type="button" className={settingsLink} onClick={() => onChange(picked.map((one) => (one.path === folder.path ? { ...one, withSignIns: !one.withSignIns } : one)))}>
                {folder.withSignIns ? "Leave them out" : "Copy them too"}
              </button>
            </p>
          )}
        </div>
      ))}
      {invoke ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="button" variant="outline" size="xs" disabled={look.isPending} onClick={() => void choose()}>
            {look.isPending && <Loader2 className="animate-spin" />}
            Choose a folder…
          </Button>
          {again.map((path) => (
            <button key={path} type="button" title={path} className={settingsLink} onClick={() => look.mutate(path)}>
              {path.split(/[\\/]/).filter(Boolean).at(-1) ?? path}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-center gap-2 pt-1">
          <Input
            aria-label="A folder to copy in"
            list="folders-before"
            value={typed}
            placeholder="~/repos/shop"
            autoComplete="off"
            spellCheck={false}
            className="h-8 min-w-0 flex-1 font-mono md:text-xs"
            onChange={(event) => {
              setTyped(event.target.value);
              look.reset();
            }}
            onKeyDown={(event) => event.key === "Enter" && add()}
          />
          <datalist id="folders-before">
            {before.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
          <Button type="button" variant="outline" size="xs" disabled={!typed.trim() || look.isPending} onClick={add}>
            {look.isPending && <Loader2 className="animate-spin" />}
            Add
          </Button>
        </div>
      )}
      {look.isError && (
        <p role="alert" className="text-xs text-destructive">
          {errorMessage(look.error)}
        </p>
      )}
      {total > COPIES_ASK_BYTES && (
        <p className={amber}>
          {large ? `${sizeText(total)} goes in, which can take a while. ` : `${sizeText(total)} is a lot to copy: it can take a while, and it takes that much of the cluster's disk. `}
          <button type="button" className={settingsLink} onClick={() => onLarge(!large)}>
            {large ? "Don't copy it" : "Copy it anyway"}
          </button>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Copies: yours stay as they are.{picked.some((folder) => folder.leftOut) && " Files your project ignores stay out."}
        {picked.length > 1 && ` Together ${sizeText(total)}.`}
      </p>
    </>
  );
}

const signInWords = ({ addresses, headers }: NonNullable<FolderLook["signIns"]>) =>
  [addresses > 0 ? `${addresses} ${addresses === 1 ? "address" : "addresses"} with a sign-in` : "", headers > 0 ? `${headers} sign-in ${headers === 1 ? "header" : "headers"}` : ""].filter(Boolean).join(" and ");

/** The kind's config files, as Settings has them: each by its path, with Show. Changed in Settings alone. */
function ConfigFiles({ kind }: { kind: { name: string; files?: readonly { path: string; text: string }[] | undefined } }) {
  const files = kind.files ?? [];
  const [shown, setShown] = useState<string>();
  return (
    <div className="flex flex-col gap-1 pt-1">
      {files.map((file) => (
        <div key={file.path} className="flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-sm">
            <FileCog className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 truncate font-mono text-xs" title={file.path}>
              {file.path}
            </span>
            <Button type="button" variant="ghost" size="xs" className="ml-auto shrink-0 text-muted-foreground" aria-label={`${shown === file.path ? "Hide" : "Show"} ${file.path}`} aria-expanded={shown === file.path} onClick={() => setShown(shown === file.path ? undefined : file.path)}>
              <FileText />
              {shown === file.path ? "Hide" : "Show"}
            </Button>
          </div>
          {shown === file.path && <Code code={file.text} language={isJsonFile(file.path) ? "json" : "text"} label={file.path} className="max-h-56" />}
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        {files.length > 0 ? `Written in before the setup. ${kind.name}'s own settings, its telemetry among them, are changed in ` : `${kind.name} has no config files. Add one in `}
        <Link to="/settings" search={{ section: "terminals" }} className={settingsLink}>
          Settings, under Terminals
        </Link>
        .
      </p>
    </div>
  );
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The item it was opened on: its task, until I choose another or none. */
  item?: TerminalItem;
  /** An item was asked for and is still being read: nothing starts without it meanwhile. */
  itemPending?: boolean;
  /** What the chat agent proposed, when it's opened from that: its kind to start with, and its text, which goes in before the item's. */
  proposal?: TerminalProposal;
  /** Runs once the cluster took the start, with the new terminal's id. */
  onStarted: (id: string) => void;
}

/**
 * How a server I added that's ticked reaches the program (PLAN.md M32, "In a terminal"): one
 * that has a command started in the container by sluis, its secrets into its own environment
 * there; one at an address reached by sluis, its key staying with sluis, and said when that's
 * this machine.
 */
function AddedServerWords({ server }: { server: McpServerView }) {
  const form = terminalFormOf(server.line);
  const named = secretsOfTerminalForm(form);
  /** "Its secret a goes", "Its secrets a and b go": the verb as many as the names. */
  const secretsText = (one: string, many: string) => (named.length === 1 ? ` Its secret ${named[0]} ${one}` : ` Its secrets ${named.slice(0, -1).join(", ")} and ${named.at(-1)} ${many}`);
  if (form.how === "command")
    return (
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{server.name}</span>: sluis starts <span className="font-mono">{[form.command, ...form.args].join(" ")}</span> in the container
        {server.line.container ? ", its form for a container" : ""}, so its image needs what that takes.
        {named.length > 0 && secretsText("goes into its own environment there.", "go into its own environment there.")}
      </p>
    );
  return (
    <>
      <p className="text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{server.name}</span>: sluis reaches <span className="font-mono">{form.url}</span> and passes its messages on.
        {named.length > 0 && secretsText("stays with sluis.", "stay with sluis.")}
      </p>
      {isThisMachine(form.url) && <p className={amber}>That address is this machine&apos;s: through it, a program in the container uses what runs here.</p>}
    </>
  );
}

export function NewTerminalDialog({ open, onOpenChange, item: openedOn, itemPending = false, proposal, onStarted }: Props) {
  const kinds = useSetting("terminals.kinds").value;
  /** The MCP servers I added, each with the tools sluis's last look at it saw: listed, never started, by asking. */
  const added = useMcpServers({ enabled: open }).data?.servers ?? [];
  const clusters = useTerminalClusters().data;
  const saved = useSecrets().data?.secrets ?? [];
  /** The clusters I switched on that sluis reaches, as the settings page lists them. */
  const places = useMemo(() => (clusters?.contexts ?? []).filter((row) => row.enabled && !row.moved && !row.cant), [clusters]);

  const [kindName, setKindName] = useState<string>();
  const [context, setContext] = useState<string>();
  const [without, setWithout] = useState<string[]>([]);
  const [addedSecrets, setAdded] = useState<TerminalSecret[]>([]);
  const [as, setAs] = useState("");
  const [secret, setSecret] = useState("");
  const [showTask, setShowTask] = useState(false);
  /** The item chosen here: none chosen yet is the one it was opened on, and null is no item. */
  const [pickedItem, setPickedItem] = useState<TerminalItem | null>();
  /** My own words, from Context. */
  const [words, setWords] = useState("");
  const item = pickedItem === undefined ? openedOn : (pickedItem ?? undefined);
  const [folders, setFolders] = useState<Picked[]>([]);
  /** I said yes to copies of more than a GB together: asked again for another folder. */
  const [large, setLarge] = useState(false);
  /** The MCP servers for this start with their tools, once one was ticked: none until then. */
  const [mcp, setMcp] = useState<TerminalMcp>();
  /** The network chosen for this start, its list as typed: the kind's until I choose. */
  const [networkChoice, setNetworkChoice] = useState<{ network: TerminalNetworkKind; addresses: string }>();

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
  const proposedKind = proposal?.kind;
  // Each opening starts from the kind's own: what was left out or added last time was for that start alone.
  useEffect(() => {
    if (!open) return;
    setWithout([]);
    setAdded([]);
    setAs("");
    setSecret("");
    setShowTask(false);
    setPickedItem(undefined);
    setWords("");
    setFolders([]);
    setLarge(false);
    setMcp(undefined);
    setNetworkChoice(undefined);
    if (proposedKind) setKindName(proposedKind);
    reset();
  }, [open, reset, proposedKind]);

  const secrets = kind ? [...kind.secrets.filter((one) => !without.includes(one.as)), ...addedSecrets] : [];
  const inFiles = secretsInFiles(kind?.files);
  // The network: the kind's, until I choose another for this start.
  const network = networkChoice?.network ?? kind?.network ?? "addresses";
  const addressesText = networkChoice?.addresses ?? kind?.addresses.join(", ") ?? "";
  const entries = network === "addresses" ? networkEntriesOf(addressesText) : [];
  const entryProblems = entries.flatMap((entry) => networkEntryProblem(entry) ?? []);
  // Nothing listed: it reaches nothing at all, which is mine to choose (2026-12-19).
  const nothing = reachesNothing({ network, addresses: entries });
  // A list only on a cluster that holds a terminal to its network, or isn't known not to (2026-12-18).
  const networkHeld = !place || networkChoosable(network, place.network);
  const networkReady = networkHeld && entryProblems.length === 0;
  // What the kind needs that this network won't let through, from the settings alone (PLAN.md M33): nothing on a cluster known not to hold it.
  const unreached = kind ? kindAddressChecks(kind.files, { network, addresses: entries.filter((entry) => !networkEntryProblem(entry)) }, place?.network?.held).filter((check) => check.verdict === "blocked" || check.verdict === "itself") : [];
  // sluis's own without the tools I switched off in Settings, even ticked before I did.
  const sluisOff = useSetting("ai.mcp.sluisToolsOff").value;
  const sluisServer = useMemo(() => sluisTree(sluisOff), [sluisOff]);
  const picked = mcp ?? {};
  const chosen = picked.sluis ? withMcpTools(picked, "sluis", picked.sluis.filter((tool) => !sluisOff.includes(tool))) : picked;
  const servers = mcpServersOn(chosen);
  /** What can leave a container on the internet, said in one line: each part is many, so the line says "are". */
  const addedOn = added.filter((server) => servers.includes(server.name));
  const inReach = [
    secrets.length > 0 && "its secrets",
    folders.length > 0 && "the copies",
    servers.includes("sluis") && "the work items it reads through sluis's MCP server",
    addedOn.length > 0 && "what the MCP servers you added give it",
  ].filter((part): part is string => part !== false);
  const isLarge = folders.reduce((sum, folder) => sum + folder.bytes, 0) > COPIES_ASK_BYTES;
  const leaveOut = (one: TerminalSecret) => {
    if (addedSecrets.some((other) => other.as === one.as)) setAdded((before) => before.filter((other) => other.as !== one.as));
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
      {/* No taller than the window: the title and Start stay put, and what's between them scrolls, as the MCP tree opened makes it long. */}
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New terminal</DialogTitle>
          <DialogDescription>A short-lived container. It gets what&apos;s below, and nothing else of sluis.</DialogDescription>
        </DialogHeader>
        {/* The margins give the focus rings room inside the box that scrolls. */}
        <div className="-mx-6 -my-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-6 py-1">
          <Row label="Task" htmlFor="terminal-task">
            {proposal && (
              <div className="flex flex-col gap-0.5">
                <span className="text-[11px] font-medium text-muted-foreground">What the agent proposed it for</span>
                {/* Whole, as it goes in: it scrolls in its own box. */}
                <p className="max-h-32 overflow-auto rounded-md bg-muted/60 px-2 py-1.5 text-sm whitespace-pre-wrap wrap-anywhere">{proposal.task}</p>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <ItemSearch
                label="Search for a work item"
                chosenId={item?.id}
                empty="No work item matches."
                none={item ? { label: "No work item", onPick: () => (setPickedItem(null), setShowTask(false)) } : undefined}
                onPick={(picked) => setPickedItem(terminalItemOf(picked))}
                trigger={
                  <Button id="terminal-task" type="button" variant="outline" role="combobox" disabled={itemPending && pickedItem === undefined} className={`${PICKER_BUTTON} min-w-0 flex-1`}>
                    {item ? (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <TypeIcon system={item.system} type={item.type} kind={item.kind} className="shrink-0" />
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.displayId}</span>
                        <span className="min-w-0 truncate">{item.title}</span>
                      </span>
                    ) : (
                      <span className="truncate text-muted-foreground">{itemPending && pickedItem === undefined ? "Reading the item…" : "No work item. Choose one…"}</span>
                    )}
                    <ChevronsUpDown className="opacity-50" />
                  </Button>
                }
              />
              {item && (
                <Button type="button" variant="ghost" size="sm" className="shrink-0 text-muted-foreground" aria-expanded={showTask} onClick={() => setShowTask((shown) => !shown)}>
                  <FileText />
                  {showTask ? "Hide" : "Show"}
                </Button>
              )}
            </div>
            {item && showTask ? (
              <TaskText itemId={item.id} />
            ) : (
              <p className="text-xs text-muted-foreground">
                {item ? `As /sluis/task.md${proposal ? ", after what the agent proposed it for" : ""}: the item, its parents, children, links and last comments.` : "A work item gives the terminal its task: the item with what's around it, as /sluis/task.md."}
              </p>
            )}
          </Row>
          <Row label="Context" htmlFor="terminal-words">
            <Textarea
              id="terminal-words"
              rows={3}
              value={words}
              maxLength={START_WORDS_MAX}
              placeholder={item || proposal ? "Anything to add: where to start, what to leave alone." : "What it's to do, in your words: the work, what done looks like, what to leave alone."}
              className="min-h-0 md:text-sm"
              onChange={(event) => setWords(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {item || proposal ? "Your own words, at the top of /sluis/task.md." : words.trim() ? "Your own words, as /sluis/task.md: with no work item, this is its task." : "With no work item, this is its task, as /sluis/task.md. Left empty too, the file says it has none."}
              {words.length > START_WORDS_MAX * 0.8 && ` ${words.length.toLocaleString()} of ${START_WORDS_MAX.toLocaleString()} characters.`}
            </p>
          </Row>
          <Row label="Start" htmlFor="terminal-kind">
            {kind ? (
              <>
                <Select value={kind.name} onValueChange={(name) => (setKindName(name), setWithout([]), setNetworkChoice(undefined))}>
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
                <ConfigFiles key={kind.name} kind={kind} />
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
          <Row label="Files">
            <Folders
              picked={folders}
              onChange={(next) => {
                if (next.length > folders.length) setLarge(false);
                setFolders(next);
              }}
              large={large}
              onLarge={setLarge}
            />
          </Row>
          <Row label="Secrets">
            {/* Listed is added, with no switch beside it: what isn't here isn't in the container. */}
            {secrets.length === 0 && inFiles.length === 0 && <p className="pt-2 text-sm text-muted-foreground">None</p>}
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
            {/* Named in the kind's config files, which every start of it writes in: not left out here, but there. */}
            {inFiles.map(({ secret: name, paths }) => {
              const known = saved.find((entry) => entry.name === name && entry.saved);
              return (
                <div key={`file ${name}`} className="flex flex-col pt-1">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="font-mono text-xs">{name}</span>
                    <span className="min-w-0 text-xs wrap-anywhere text-muted-foreground">in {paths.join(" and ")}</span>
                  </div>
                  {!known ? (
                    <p className={amber}>No secret is saved as {name}. Save it under Secrets in Settings.</p>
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
            <Row label="Network" htmlFor="terminal-network">
              <Select value={network} onValueChange={(chosen) => setNetworkChoice({ network: chosen as TerminalNetworkKind, addresses: addressesText })}>
                <SelectTrigger id="terminal-network" size="sm" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TERMINAL_NETWORKS.map((one) => (
                    <SelectItem key={one} value={one} disabled={place !== undefined && !networkChoosable(one, place.network)}>
                      {TERMINAL_NETWORK_WORDS[one].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {place && !networkHeld && <p className="text-xs text-destructive">{networkNotHeldWords(place.name)} Choose the internet for this start.</p>}
              {network === "addresses" && (
                <Input
                  aria-label="Addresses and names for this start"
                  value={addressesText}
                  placeholder="model.example.com:443, 192.0.2.0/24"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-8 font-mono md:text-xs"
                  onChange={(event) => setNetworkChoice({ network: "addresses", addresses: event.target.value })}
                />
              )}
              <p className="text-xs text-muted-foreground">
                {networkHeld && !nothing && `${networkDescription(network, place?.network, `${place?.name ?? "the cluster"} keeps nothing back`)} `}
                {networkChoice ? `${kind.name}'s own is ${reachesNothing(kind) ? "an empty list" : TERMINAL_NETWORK_WORDS[kind.network].label.toLowerCase()}.` : `${kind.name}'s own, from Settings.`}
              </p>
              {nothing && networkHeld && <p className={amber}>{NOTHING_LISTED_WARNING}</p>}
              {entryProblems.map((problem) => (
                <p key={problem} className="text-xs text-destructive">
                  {problem}
                </p>
              ))}
              {unreached.map((check) => (
                <p key={kindAddressLabel(check)} className={amber}>
                  {kindAddressLabel(check)}, from {check.from.join(" and ")}: {check.words}
                </p>
              ))}
              {network === "internet" && inReach.length > 0 && <p className={amber}>What&apos;s in the container can leave it: {inReach.length > 1 ? `${inReach.slice(0, -1).join(", ")} and ${inReach.at(-1)}` : inReach[0]} are in reach of the internet.</p>}
            </Row>
          )}
          {kind && (
            <Row label="MCP">
              <div className="pt-1">
                {sluisServer.groups.length > 0 ? (
                  <McpTree server={sluisServer} tools={chosen.sluis ?? []} onChange={(next) => setMcp(withMcpTools(chosen, "sluis", next))} />
                ) : (
                  <p className="py-1 pl-6 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{sluisServer.label}</span>: every tool of it is switched off, in Settings, under AI, MCP servers.
                  </p>
                )}
              </div>
              {added.map((server) =>
                server.looked ? (
                  <McpTree key={server.name} server={addedTree(server)} tools={chosen[server.name] ?? []} onChange={(next) => setMcp(withMcpTools(chosen, server.name, next))} />
                ) : (
                  <p key={server.name} className="py-1 pl-6 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">{server.name}</span>: sluis hasn&apos;t looked at it yet, so it doesn&apos;t know its tools. Look at it in Settings, under AI, MCP servers.
                  </p>
                ),
              )}
              {addedOn.map((server) => (
                <AddedServerWords key={server.name} server={server} />
              ))}
              <p className="text-xs text-muted-foreground">
                {servers.length > 0 ? (
                  <>
                    Its program finds {servers.length > 1 ? "them" : "it"} in <span className="font-mono">{MCP_CONFIG_PATH}</span>. sluis passes on the tools ticked here and no other.
                    {addedOn.some((server) => server.how === "command") && " The program has a shell in the container, so it could start a server there itself, with every tool."}
                  </>
                ) : (
                  "Off: its program reaches no MCP server through sluis."
                )}
              </p>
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
            disabled={!kind || !place || !networkReady || (isLarge && !large) || (itemPending && pickedItem === undefined) || start.isPending}
            onClick={() => kind && place && start.mutate({ kind: kind.name, context: place.name, ...(item ? { itemId: item.id } : {}), ...(words.trim() ? { words: words.trim() } : {}), ...(proposal ? { proposal: proposal.id } : {}), folders: folders.map((folder) => ({ path: folder.path, ...(folder.withSignIns ? { withSignIns: true } : {}) })), ...(isLarge ? { largeCopies: large } : {}), without: without.filter((name) => kind.secrets.some((one) => one.as === name)), secrets: addedSecrets, mcp: chosen, network, ...(network === "addresses" ? { addresses: entries } : {}) })}
          >
            {start.isPending && <Loader2 className="animate-spin" />}
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
