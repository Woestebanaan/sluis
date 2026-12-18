/**
 * MCP servers, a part of AI on the Settings page since 2026-12-18 and a section of its own before
 * (PLAN.md M32, "On the Settings page"), as the pictures of 2026-12-14
 * showed it: a server a row, with how it is now and how many of its tools are on for the agents,
 * and its tools under it, a tick on each, in columns every row shares. Under them, what the
 * tools that are on take of each question, and the calls the agents made, and mine with Try it
 * (try-mcp-tool.tsx).
 *
 * `mcp.servers` and `mcp.tools` are settings, and their rows are the setting rows of the page
 * (setting.tsx hands these controls in). Their changes go through the api's own routes for the
 * servers, not a setting's plain change: switching a tool on keeps what I saw of it, which is
 * what the model reads, and Add saves the values I keep secret first. A look is my click, and it
 * starts the server.
 */
import { aboutTokens, mcpToolsBudget, type McpCallView, type McpServerView, type McpServersView, type McpToolView } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { ChevronRight, CircleAlert, FolderX, Loader2, Pencil, Play, Plus, RefreshCw, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { AddMcpServers, howText } from "@/components/mcp-servers/add-mcp-servers";
import { TryMcpTool } from "@/components/mcp-servers/try-mcp-tool";
import type { SettingControlProps } from "@/components/setting-row";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { dateTime, errorMessage, timeOfDay } from "@/lib/format";
import { useChatContext } from "@/lib/model-server";
import { queryKeys, useMcpServers } from "@/lib/queries";

const number = (value: number) => value.toLocaleString("en-US");
const tokensOf = (tools: readonly Pick<McpToolView, "size">[]) => aboutTokens(tools.reduce((sum, tool) => sum + tool.size, 0));
const stateOf = (on: number, of: number): boolean | "indeterminate" => (on === 0 ? false : on === of ? true : "indeterminate");
const PARTLY = "data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/45 data-[state=indeterminate]:text-primary-foreground";

/** The servers' answer in place of what the page had, and the settings read again: the two settings changed with it. */
function useAnswered() {
  const client = useQueryClient();
  return (view: McpServersView) => {
    client.setQueryData(queryKeys.mcpServers, view);
    void client.invalidateQueries({ queryKey: queryKeys.settings, predicate: (query) => query.queryKey[1] !== "mcp-servers" });
  };
}

/** How a server is now, in a few words, with its dot. */
function StateWords({ server }: { server: McpServerView }) {
  const { state } = server;
  const [dot, words] =
    state.kind === "running"
      ? ["bg-emerald-500", server.how === "command" ? `Running since ${timeOfDay(state.since)}` : `Answers since ${timeOfDay(state.since)}`]
      : state.kind === "starting"
        ? ["bg-amber-500", "Starting…"]
        : state.kind === "failed"
          ? ["bg-destructive", state.why.includes("ended by itself") ? "Ended" : server.how === "command" ? "Couldn't start" : "Couldn't reach it"]
          : ["bg-muted-foreground/40", "Not running"];
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5 leading-5">
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot)} />
        {words}
      </span>
      <span className="text-xs text-muted-foreground">{server.how === "command" ? "sluis starts it" : "runs where you started it"}</span>
    </div>
  );
}

/**
 * A server's tools, a tick on each, in columns every row shares: the tick, the name, what the
 * server says the tool does with its own word on it, and its size in tokens.
 */
function ToolRows({ server, on, busy, onSwitch }: { server: McpServerView; on: readonly string[]; busy: boolean; onSwitch: (on: string[]) => void }) {
  return (
    <div role="group" aria-label={`Tools of ${server.name}`} className="grid grid-cols-[auto_max-content_minmax(0,1fr)_auto_auto] gap-x-1.5">
      <div className="col-span-full grid grid-cols-subgrid pb-1 text-xs leading-5 text-muted-foreground">
        <span className="col-start-2">Tool</span>
        <span className="col-span-2 pl-2.5">What its server says it does</span>
        <span className="text-right">Tokens</span>
      </div>
      {server.tools.map((tool) => {
        const marks = [
          tool.readOnly && { words: "says it only reads", title: "The server's own word, which sluis can't check" },
          tool.destructive && { words: "says it can destroy", title: "The server's own word: it may change or delete something" },
          tool.changed && { words: "changed", title: "Its server says something else of it now. The agents read it as you saw it, until you switch it off and on again." },
          tool.gone && { words: "gone", title: "The last look didn't see it: its server no longer offers it." },
        ].filter((mark): mark is { words: string; title: string } => Boolean(mark));
        return (
          <label key={tool.name} className="col-span-full grid grid-cols-subgrid items-start py-0.5" title={tool.problem}>
            <Checkbox
              className="mt-0.5"
              aria-label={tool.name}
              checked={on.includes(tool.name)}
              disabled={busy || (!tool.on && tool.problem !== undefined)}
              onCheckedChange={(checked) => onSwitch(checked === true ? [...on, tool.name] : on.filter((name) => name !== tool.name))}
            />
            <span className={cn("font-mono text-xs leading-5", tool.problem && !tool.on && "text-muted-foreground line-through")}>{tool.name}</span>
            <span className={cn("min-w-0 pl-2.5 text-xs leading-5 text-muted-foreground", marks.length === 0 && "col-span-2")}>
              {tool.problem && !tool.on ? <span className="text-destructive">{tool.problem}</span> : tool.description || <em>No words from its server</em>}
            </span>
            {marks.length > 0 && (
              <span className="flex flex-wrap justify-end gap-1">
                {marks.map((mark) => (
                  <span key={mark.words} className={cn("mt-px rounded-full border px-1.5 text-[11px] leading-4 whitespace-nowrap text-muted-foreground", (mark.words === "changed" || mark.words === "gone") && "border-amber-500/60 text-amber-700 dark:text-amber-400")} title={mark.title}>
                    {mark.words}
                  </span>
                ))}
              </span>
            )}
            <span className="min-w-8 pl-1.5 text-right text-xs leading-5 tabular-nums text-muted-foreground">{tool.size > 0 ? number(aboutTokens(tool.size)) : ""}</span>
          </label>
        );
      })}
    </div>
  );
}

function ServerRows({ server, names }: { server: McpServerView; names: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [emptying, setEmptying] = useState(false);
  const [trying, setTrying] = useState(false);
  const answered = useAnswered();
  const client = useQueryClient();
  const look = useMutation({
    mutationFn: () => api.lookAtMcpServer(server.name),
    onSuccess: (view) => {
      answered(view);
      setOpen(true);
    },
    // A look that failed changed how the server is: the list says so.
    onError: () => void client.invalidateQueries({ queryKey: queryKeys.mcpServers }),
  });
  const switchTools = useMutation({ mutationFn: (tools: string[]) => api.switchMcpTools(server.name, tools), onSuccess: answered });
  const remove = useMutation({
    mutationFn: () => api.removeMcpServer(server.name),
    onSuccess: (view) => {
      answered(view);
      setRemoving(false);
    },
  });
  const empty = useMutation({
    mutationFn: () => api.emptyMcpServerFolder(server.name),
    onSuccess: (view) => {
      answered(view);
      setEmptying(false);
    },
  });
  /** What a server keeps in its folder, said where a click empties it. */
  const kept = "what it kept there goes, such as a browser's profile with your sign-ins, screenshots and downloads";
  const count = server.tools.length;
  // While a switch is on its way, the ticks show what it asked for.
  const on = switchTools.isPending ? switchTools.variables : server.tools.filter((tool) => tool.on).map((tool) => tool.name);
  const ticked = server.tools.filter((tool) => on.includes(tool.name));
  const switchable = server.tools.filter((tool) => !tool.problem);
  const env = Object.entries({ ...server.line.env, ...server.line.headers });
  const problem = look.error ?? switchTools.error;
  return (
    <TableBody aria-label={server.name} className="border-b last:border-b-0 [&_tr]:border-0 [&_tr]:hover:bg-transparent">
      <TableRow>
        <TableCell className="pl-2 align-top whitespace-normal">
          {/* The arrow 8px in, the tick 34px, the name 56px: the tools below stand under the last two. */}
          <div className="flex items-start gap-1.5">
            <button
              type="button"
              aria-expanded={open}
              aria-label={`Tools of ${server.name}`}
              disabled={count === 0}
              className="rounded p-0.5 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-30"
              onClick={() => setOpen(!open)}
            >
              <ChevronRight aria-hidden className={cn("size-4 transition-transform", open && "rotate-90")} />
            </button>
            <Checkbox
              aria-label={`All tools of ${server.name}`}
              className={cn("mt-0.5", PARTLY)}
              disabled={count === 0 || switchTools.isPending}
              checked={stateOf(ticked.length, count)}
              // None on: every one that can be. Some or all: none.
              onCheckedChange={() => switchTools.mutate(ticked.length === 0 ? switchable.map((tool) => tool.name) : [])}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-mono leading-5 font-medium">{server.name}</span>
              <span className="font-mono text-xs break-all text-muted-foreground">{howText(server.line)}</span>
              {env.map(([name, value]) => (
                <span key={name} className="font-mono text-xs break-all text-muted-foreground">
                  {server.line.headers && name in server.line.headers ? `${name}: ${value}` : `${name}=${value}`}
                </span>
              ))}
            </div>
          </div>
        </TableCell>
        <TableCell className="align-top">
          <StateWords server={server} />
        </TableCell>
        <TableCell className={cn("align-top leading-5 whitespace-normal", (count === 0 || ticked.length === 0) && "text-muted-foreground")}>
          {count === 0 ? "Not looked at yet" : ticked.length === 0 ? `Off: none of ${count} tools` : `${ticked.length} of ${count} tools, about ${number(tokensOf(ticked))} tokens`}
        </TableCell>
        <TableCell className="py-1.5 pr-3 align-top">
          <div className="flex items-center justify-end gap-1">
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-7"
              aria-label={`Look at ${server.name}'s tools`}
              title={count === 0 ? "Look at its tools: sluis starts it" : "Look at its tools again"}
              disabled={look.isPending}
              onClick={() => look.mutate()}
            >
              {look.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-7"
              aria-label={`Try one of ${server.name}'s tools`}
              title={count === 0 ? "Try a tool: look at its tools first" : "Try a tool: one call, to see what comes back"}
              disabled={count === 0}
              onClick={() => setTrying(true)}
            >
              <Play />
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" className="size-7" aria-label={`Change ${server.name}`} title="Change" onClick={() => setChanging(true)}>
              <Pencil />
            </Button>
            {server.folder && (
              <Button type="button" size="icon-sm" variant="ghost" className="size-7" aria-label={`Empty ${server.name}'s folder`} title="Empty its folder" onClick={() => setEmptying(true)}>
                <FolderX />
              </Button>
            )}
            <Button type="button" size="icon-sm" variant="ghost" className="size-7 text-destructive hover:text-destructive" aria-label={`Remove ${server.name}`} title="Remove" onClick={() => setRemoving(true)}>
              <Trash2 />
            </Button>
          </div>
          {trying && <TryMcpTool server={server} open={trying} onOpenChange={setTrying} />}
          <Dialog
            open={emptying}
            onOpenChange={(next) => {
              setEmptying(next);
              empty.reset();
            }}
          >
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Empty {server.name}&apos;s folder?</DialogTitle>
                <DialogDescription className="break-words">
                  sluis stops it and empties {server.folder}: {kept}. It starts with an empty one at its next call.
                </DialogDescription>
              </DialogHeader>
              {empty.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {errorMessage(empty.error)}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEmptying(false)}>
                  Keep it
                </Button>
                <Button type="button" variant="destructive" disabled={empty.isPending} onClick={() => empty.mutate()}>
                  {empty.isPending && <Loader2 className="animate-spin" />}
                  Empty it
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          {changing && <AddMcpServers open={changing} onOpenChange={setChanging} names={names} server={{ name: server.name, line: server.line }} />}
          <Dialog
            open={removing}
            onOpenChange={(next) => {
              setRemoving(next);
              remove.reset();
            }}
          >
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Remove {server.name}?</DialogTitle>
                <DialogDescription className="break-words">
                  The agents lose its tools, and sluis stops it{server.folder ? ` and empties its folder, ${server.folder}: ${kept}` : ""}.
                  {server.secrets.length > 0 ? ` Its secrets stay under Secrets: ${server.secrets.join(", ")}.` : ""}
                </DialogDescription>
              </DialogHeader>
              {remove.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {errorMessage(remove.error)}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setRemoving(false)}>
                  Keep it
                </Button>
                <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
                  {remove.isPending && <Loader2 className="animate-spin" />}
                  Remove
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TableCell>
      </TableRow>
      {(server.state.kind === "failed" || problem || (server.state.kind === "running" && server.state.toolsChanged)) && (
        <TableRow>
          <TableCell colSpan={4} className="p-0 whitespace-normal">
            <div className="flex flex-col gap-1 pr-3 pb-3 pl-[34px] text-xs leading-5">
              {problem ? (
                <p role="alert" className="flex items-start gap-1.5 text-destructive">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  {errorMessage(problem)}
                </p>
              ) : server.state.kind === "failed" ? (
                <p className="flex items-start gap-1.5 text-destructive">
                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                  {server.state.why}
                </p>
              ) : (
                <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                  It says its tools changed. Look at them again to see what it offers now: the agents read each one that&apos;s on as you saw it.
                </p>
              )}
              {server.errorLines.length > 0 && server.state.kind === "failed" && (
                <details className="text-muted-foreground">
                  <summary className="cursor-pointer">What it wrote</summary>
                  <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-muted px-2 py-1 font-mono text-[11px] whitespace-pre-wrap">{server.errorLines.join("\n")}</pre>
                </details>
              )}
            </div>
          </TableCell>
        </TableRow>
      )}
      {open && count > 0 && (
        <TableRow>
          <TableCell colSpan={4} className="p-0 whitespace-normal">
            {/* Its width is the table's, not its longest line's. */}
            <div className="w-0 min-w-full">
              <div className="pt-1 pr-3 pb-3 pl-[34px]">
                <ToolRows server={server} on={on} busy={switchTools.isPending} onSwitch={(tools) => switchTools.mutate(tools)} />
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  );
}

/** `mcp.servers`' control: the servers, a row each, and Add. */
export function McpServersControl({ controlId }: SettingControlProps) {
  const servers = useMcpServers();
  const [adding, setAdding] = useState(false);
  const list = servers.data?.servers ?? [];
  const names = list.map((server) => server.name);
  if (servers.isError) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {errorMessage(servers.error)}
      </p>
    );
  }
  if (!servers.data) return <Loader2 aria-label="Loading the servers" className="size-4 animate-spin text-muted-foreground" />;
  const add = (
    <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
      <Plus /> Add servers
    </Button>
  );
  return (
    <div id={controlId} className="flex flex-col gap-3">
      {list.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-4 text-sm">
          <span className="font-medium">No MCP servers yet</span>
          <span className="text-muted-foreground">Add one as other programs take it. Playwright MCP, a browser the agents can use:</span>
          <pre className="rounded-md bg-muted px-3 py-2 font-mono text-xs">{`{\n  "mcpServers": {\n    "playwright": {\n      "command": "npx",\n      "args": ["@playwright/mcp@0.0.87"]\n    }\n  }\n}`}</pre>
          {add}
        </div>
      ) : (
        <>
          <div className="rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-3">Server</TableHead>
                  <TableHead>Now</TableHead>
                  <TableHead>On for the agents</TableHead>
                  <TableHead className="pr-3 text-right">
                    <span className="sr-only">What to do</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              {list.map((server) => (
                <ServerRows key={server.name} server={server} names={names} />
              ))}
            </Table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">
              Each starts in a folder of its own, in <span className="font-mono">{servers.data.folder}</span>
            </span>
            {add}
          </div>
        </>
      )}
      {adding && <AddMcpServers open={adding} onOpenChange={setAdding} names={names} />}
    </div>
  );
}

/**
 * `mcp.tools`' control: what the tools that are on take of every question, against what's
 * proposed: a sixteenth of the chat model's context, as its server says it (core's mcpToolsBudget).
 */
export function McpToolsControl({ controlId }: SettingControlProps) {
  const servers = useMcpServers().data?.servers ?? [];
  const on = servers.flatMap((server) => server.tools.filter((tool) => tool.on));
  const total = tokensOf(on);
  const context = useChatContext();
  const budget = mcpToolsBudget(context.tokens);
  const over = total > budget;
  return (
    <div id={controlId} className="flex flex-col gap-1.5 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span>
          {on.length === 0 ? (
            <span className="text-muted-foreground">None is on: the agents have only their own tools.</span>
          ) : (
            <>
              On for the chat and the fields&apos; agents: <span className="font-medium">{on.length === 1 ? "1 tool" : `${on.length} tools`}</span>, about {number(total)} tokens of every question
            </>
          )}
        </span>
        <span className={cn("text-xs text-muted-foreground", over && "text-amber-700 dark:text-amber-400")}>
          {number(total)} of {number(budget)}, a sixteenth of the model&apos;s context of {number(context.tokens)}
          {context.said ? "" : ", which the agent counts while its server doesn't say"}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full", over ? "bg-amber-500" : "bg-primary")} style={{ width: `${Math.min(100, (total / budget) * 100)}%` }} />
      </div>
      {over && <p className="text-xs text-amber-700 dark:text-amber-400">That&apos;s more than the {number(budget)} proposed: every question carries them, and leaves less room for the conversation and what the tools find.</p>}
      <p className="text-xs text-muted-foreground">Switch a server&apos;s tools under MCP servers, above. For a terminal, a server&apos;s tools are ticked when it&apos;s started, in New terminal: none is on there until then.</p>
    </div>
  );
}

const callTaken = (call: McpCallView) => (call.ms < 1000 ? `${call.ms} ms` : `${(call.ms / 1000).toFixed(1)} s`);

/** The calls the agents made, and mine with Try it, the last 30 days, newest first. Not a setting: a record. */
export function McpCalls() {
  const calls = useMcpServers().data?.calls;
  if (!calls) return null;
  return (
    <section aria-label="The calls the agents made" className="flex flex-col gap-2">
      {/* A heading under the part's own (ai-settings.tsx), as the embeddings model's is under Duplicate detection. */}
      <header className="flex flex-col gap-1">
        <h4 className="text-sm font-medium">The calls the agents made</h4>
        <p className="text-sm text-muted-foreground">Each call of a server&apos;s tool, and yours with Try it, with what was sent, kept 30 days. Never what came back.</p>
      </header>
      {calls.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet.</p>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-3">When</TableHead>
                <TableHead>For</TableHead>
                <TableHead>Tool</TableHead>
                <TableHead>What was sent</TableHead>
                <TableHead className="pr-3 text-right">How it went</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {calls.map((call) => (
                <TableRow key={call.id}>
                  <TableCell className="pl-3 align-top text-xs whitespace-nowrap">{dateTime(call.at)}</TableCell>
                  <TableCell className="align-top text-xs">{call.by === "chat" ? "The chat" : call.by === "me" ? "You, with Try it" : `A field's agent${call.field ? `, ${call.field}` : ""}`}</TableCell>
                  <TableCell className="align-top font-mono text-xs">
                    {call.server} › {call.tool}
                  </TableCell>
                  <TableCell className="max-w-80 truncate align-top font-mono text-xs text-muted-foreground" title={call.sent}>
                    {call.sent}
                  </TableCell>
                  <TableCell className="pr-3 text-right align-top text-xs">
                    {call.problem ? (
                      <Badge variant="destructive" title={call.problem}>
                        Failed, {callTaken(call)}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">
                        {number(call.answerChars ?? 0)} characters, {callTaken(call)}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/** The warning above the servers: what a tool that's on is. */
export function McpWarning() {
  return (
    <aside aria-label="A tool that's on is the agents' to use" className="flex items-start gap-3 rounded-lg border border-dashed border-amber-600/50 bg-amber-500/5 p-3">
      <span className="mt-0.5 text-amber-700 dark:text-amber-400">
        <TriangleAlert className="size-4" />
      </span>
      <div className="flex flex-col gap-0.5 text-sm">
        <span className="font-medium">A tool that&apos;s on is the agents&apos; to use, without asking you</span>
        <span className="text-muted-foreground">
          It does what its server can, at once: no draft, no Apply. A browser opens any address this computer reaches, signed in wherever its profile is, and what an agent read can leave in an address or a search. Every tool
          starts off, and sluis switches none on.
        </span>
      </div>
    </aside>
  );
}
