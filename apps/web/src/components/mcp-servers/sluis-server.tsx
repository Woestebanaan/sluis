/**
 * sluis's own MCP server under Settings › AI › MCP servers (2026-12-18, at my request: "add the
 * mcp server to the settings list (which you cannot change) but I want to be able to enable and
 * disable tools. all tools should be enabled by default"), as the prototype's pictures showed it:
 * the first row of the servers' table, built in, with its address and a lock where a server I
 * added has Change and Remove, and its tools under it in their groups, a tick on each.
 *
 * What a tick switches is the setting `ai.mcp.sluisToolsOff`: the tools another MCP client and a
 * terminal's program don't get (the agent's MCP endpoint asks for it at each message; New
 * terminal leaves them out). Every tool is on until I switch it off. The chat and the fields'
 * agents keep their own tools either way. Nothing here is a server sluis starts: it's the agent's
 * endpoint, which runs while sluis does.
 *
 * The setting's own row, `SluisToolsControl`, says which are off and points here, as `ai.mcp.tools`'
 * row does for the servers I added.
 */
import { aboutTokens, mcpToolsOf, sluisToolsOn, TERMINAL_MCP_TOOLS, TERMINAL_MCP_WORDS } from "@planner/core";
import { cn } from "cn";
import { ChevronRight, CircleAlert, Lock } from "lucide-react";
import { useState } from "react";
import type { SettingControlProps } from "@/components/setting-row";
import { PARTLY, stateOf } from "@/components/terminals/mcp-tree";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { TableBody, TableCell, TableRow } from "@/components/ui/table";
import { errorMessage } from "@/lib/format";
import { useSwitchSluisTools } from "@/lib/queries";

const GROUPS = TERMINAL_MCP_TOOLS.sluis;
const EVERY = mcpToolsOf("sluis");
/** A group's heading: Draft says what a draft is, since a tool here never changes an item. */
const GROUP_WORDS: Readonly<Record<string, string>> = { Draft: "Draft: nothing changes until you apply" };
const number = (value: number) => value.toLocaleString("en-US");
const tokensOf = (names: readonly string[]) => aboutTokens(EVERY.filter((tool) => names.includes(tool.name)).reduce((sum, tool) => sum + tool.size, 0));

/** sluis's row in the servers' table, and its tools under it while it's open. */
export function SluisServerRows() {
  const [open, setOpen] = useState(false);
  const { on, switchTools, switching } = useSwitchSluisTools();
  const busy = switching.isPending;
  const address = `${location.origin}/agent/mcp`;
  return (
    <TableBody aria-label="sluis" className="border-b last:border-b-0 [&_tr]:border-0 [&_tr]:hover:bg-transparent">
      <TableRow>
        <TableCell className="pl-2 align-top whitespace-normal">
          {/* As a server I added has it: the arrow, the tick, the name, and the tools below under the last two. */}
          <div className="flex items-start gap-1.5">
            <button
              type="button"
              aria-expanded={open}
              aria-label="Tools of sluis"
              className="rounded p-0.5 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              onClick={() => setOpen(!open)}
            >
              <ChevronRight aria-hidden className={cn("size-4 transition-transform", open && "rotate-90")} />
            </button>
            <Checkbox
              aria-label="All tools of sluis"
              className={cn("mt-0.5", PARTLY)}
              disabled={busy}
              checked={stateOf(on.length, EVERY.length)}
              // None on: every one. Some or all: none.
              onCheckedChange={() => switchTools(on.length === 0 ? EVERY.map((tool) => tool.name) : [])}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="flex items-center gap-2">
                <span className="font-mono leading-5 font-medium">sluis</span>
                <Badge variant="secondary" className="px-1.5 py-0 text-[11px]">
                  Built in
                </Badge>
              </span>
              <span className="font-mono text-xs break-all text-muted-foreground" title="Where another MCP client reaches it, with the cookie sluis_key: the run's key">
                {address}
              </span>
              <span className="text-xs text-muted-foreground">{TERMINAL_MCP_WORDS.sluis.description.replace(/\.$/, "")}</span>
            </div>
          </div>
        </TableCell>
        <TableCell className="align-top">
          <div className="flex flex-col gap-0.5">
            <span className="flex items-center gap-1.5 leading-5">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-500" />
              Runs with sluis
            </span>
            <span className="text-xs text-muted-foreground">part of sluis</span>
          </div>
        </TableCell>
        <TableCell className={cn("align-top leading-5 whitespace-normal", on.length === 0 && "text-muted-foreground")}>
          {on.length === 0 ? `Off: none of ${EVERY.length} tools` : `${on.length} of ${EVERY.length} tools, about ${number(tokensOf(on))} tokens`}
          <span className="block text-xs text-muted-foreground">for other MCP clients and terminals</span>
        </TableCell>
        <TableCell className="py-1.5 pr-3 align-top">
          <div className="flex items-center justify-end">
            <span role="img" aria-label="Part of sluis: it can't be changed or removed" title="Part of sluis: it can't be changed or removed" className="flex size-7 items-center justify-center text-muted-foreground">
              <Lock aria-hidden className="size-4" />
            </span>
          </div>
        </TableCell>
      </TableRow>
      {switching.isError && (
        <TableRow>
          <TableCell colSpan={4} className="p-0 whitespace-normal">
            <p role="alert" className="flex items-start gap-1.5 pr-3 pb-3 pl-[34px] text-xs leading-5 text-destructive">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {errorMessage(switching.error)}
            </p>
          </TableCell>
        </TableRow>
      )}
      {open && (
        <TableRow>
          <TableCell colSpan={4} className="p-0 whitespace-normal">
            {/* Its width is the table's, not its longest line's. */}
            <div className="w-0 min-w-full">
              <div className="flex flex-col gap-2 pt-1 pr-3 pb-3 pl-[34px]">
                <SluisToolRows on={on} busy={busy} onSwitch={switchTools} />
                <p className="text-xs leading-5 text-muted-foreground">
                  A tool switched off is gone from sluis&apos;s MCP server: another MCP client doesn&apos;t see it, and New terminal can&apos;t tick it. The chat and the fields&apos; agents in sluis keep
                  their own tools.
                </p>
              </div>
            </div>
          </TableCell>
        </TableRow>
      )}
    </TableBody>
  );
}

/** Its tools in their groups, a tick on each group and each tool, in the columns a server I added has: the tick, the name, what it does, its size in tokens. */
function SluisToolRows({ on, busy, onSwitch }: { on: readonly string[]; busy: boolean; onSwitch: (on: string[]) => void }) {
  return (
    <div role="group" aria-label="Tools of sluis" className="grid grid-cols-[auto_max-content_minmax(0,1fr)_auto] gap-x-1.5">
      <div className="col-span-full grid grid-cols-subgrid pb-1 text-xs leading-5 text-muted-foreground">
        <span className="col-start-2">Tool</span>
        <span className="pl-2.5">What it does</span>
        <span className="text-right">Tokens</span>
      </div>
      {GROUPS.map((group) => {
        const names = group.tools.map((tool) => tool.name);
        const groupOn = names.filter((name) => on.includes(name));
        return (
          <div key={group.label} role="group" aria-label={group.label} className="col-span-full grid grid-cols-subgrid">
            <label className="col-span-full grid grid-cols-subgrid items-center pt-1.5 pb-0.5">
              <Checkbox
                aria-label={`sluis, ${group.label}`}
                className={PARTLY}
                disabled={busy}
                checked={stateOf(groupOn.length, names.length)}
                // All on: off. Partly or none: all on.
                onCheckedChange={() => onSwitch(groupOn.length === names.length ? on.filter((name) => !names.includes(name)) : [...new Set([...on, ...names])])}
              />
              {/* The tools' ticks stand 20px further in, under the group's name. */}
              <span className="col-span-3 -ml-5 text-xs font-medium">
                {GROUP_WORDS[group.label] ?? group.label}
                <span className="ml-2 font-normal text-muted-foreground">
                  {groupOn.length} of {names.length}
                </span>
              </span>
            </label>
            {group.tools.map((tool) => (
              <label key={tool.name} className="col-span-full grid grid-cols-subgrid items-start py-0.5">
                <Checkbox
                  className="mt-0.5 ml-5"
                  aria-label={tool.name}
                  disabled={busy}
                  checked={on.includes(tool.name)}
                  onCheckedChange={(checked) => onSwitch(checked === true ? [...on, tool.name] : on.filter((name) => name !== tool.name))}
                />
                <span className={cn("font-mono text-xs leading-5", !on.includes(tool.name) && "text-muted-foreground")}>{tool.name}</span>
                <span className="min-w-0 pl-2.5 text-xs leading-5 text-muted-foreground">{tool.words}</span>
                <span className="min-w-8 pl-1.5 text-right text-xs leading-5 tabular-nums text-muted-foreground">{number(aboutTokens(tool.size))}</span>
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** `ai.mcp.sluisToolsOff`'s control: which tools are off, said in a line, and where they're switched. */
export function SluisToolsControl({ controlId, value, pending }: SettingControlProps) {
  const shown = (pending ? pending.value : value) ?? [];
  const off = Array.isArray(shown) ? shown.filter((name): name is string => typeof name === "string") : [];
  const on = sluisToolsOn(off);
  const offNames = EVERY.map((tool) => tool.name).filter((name) => off.includes(name));
  return (
    <div id={controlId} className="flex flex-col gap-1 text-sm">
      <span>
        {offNames.length === 0 ? (
          <>
            Every tool is on: <span className="font-medium">all {EVERY.length}</span>, for another MCP client and a terminal&apos;s program.
          </>
        ) : (
          <>
            <span className="font-medium">
              {on.length} of {EVERY.length} tools
            </span>{" "}
            are on. Off: <span className="font-mono text-xs">{offNames.join(", ")}</span>
          </>
        )}
      </span>
      <p className="text-xs text-muted-foreground">Switch them at sluis, under MCP servers, above.</p>
    </div>
  );
}
