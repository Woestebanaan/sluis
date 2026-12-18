/**
 * The tree of an MCP server sluis passes through to a terminal (PLAN.md M31, "sluis's MCP server
 * in a terminal"; M32, "In a terminal"): the server, its groups and each tool, a checkbox on
 * each, with what the tools that are on take of the program's context. A server is on while one
 * of its tools is. Used for one start in New terminal, for sluis's own, without the tools I
 * switched off in Settings › AI › MCP servers, and for each server I added, whose tools are the
 * ones sluis's last look at it saw, in one group. The server offers a terminal the tools ticked
 * for it and no other (apps/api's terminals/mcp.ts).
 */
import { aboutTokens, defaultMcpTools, TERMINAL_MCP_TOOLS, TERMINAL_MCP_WORDS, type McpServerView, type TerminalMcpTool } from "@planner/core";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";

/** A server as the tree draws it: its name in the start's list, its words, its tools in groups, and what its own tick switches on. */
export interface TreeServer {
  name: string;
  label: string;
  /** A group without a label is drawn as its tools alone. */
  groups: { label: string; tools: TerminalMcpTool[] }[];
  defaults: string[];
}

/** sluis's own, with its groups as they're written in core, less the tools switched off (`ai.mcp.sluisToolsOff`) and a group left with none. */
export function sluisTree(off: readonly string[]): TreeServer {
  const groups = TERMINAL_MCP_TOOLS.sluis.map((group) => ({ ...group, tools: group.tools.filter((tool) => !off.includes(tool.name)) })).filter((group) => group.tools.length > 0);
  return { name: "sluis", label: TERMINAL_MCP_WORDS.sluis.label, groups, defaults: defaultMcpTools("sluis").filter((tool) => !off.includes(tool)) };
}

/** A server I added: the tools the last look saw, in its order, every one on when its own tick is. */
export function addedTree(server: McpServerView): TreeServer {
  const tools = server.tools.filter((tool) => !tool.gone).map((tool) => ({ name: tool.name, words: tool.description, size: tool.size, byDefault: true }));
  return { name: server.name, label: server.name, groups: [{ label: "", tools }], defaults: tools.map((tool) => tool.name) };
}

const tokensText = (tools: TerminalMcpTool[]) => aboutTokens(tools.reduce((sum, tool) => sum + tool.size, 0)).toLocaleString("en-US");

/** All, some or none: a checkbox that's partly on is lighter, with the count beside it saying how much. Files' tree has the same. */
export const stateOf = (on: number, of: number): boolean | "indeterminate" => (on === 0 ? false : on === of ? true : "indeterminate");
export const PARTLY = "data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/45 data-[state=indeterminate]:text-primary-foreground";

export function McpTree({ server, tools, onChange, label = "" }: { server: TreeServer; tools: string[]; onChange: (tools: string[]) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const every = server.groups.flatMap((group) => group.tools);
  const on = every.filter((tool) => tools.includes(tool.name));
  const words = server.label;
  const named = (what: string) => (label ? `${label}: ${what}` : what);
  const keep = (names: string[]) => onChange(every.map((tool) => tool.name).filter((name) => names.includes(name)));
  const toolRow = (tool: TerminalMcpTool) => (
    <label key={tool.name} className="ml-6 flex min-w-0 items-center gap-2 py-0.5">
      <Checkbox aria-label={named(tool.name)} checked={tools.includes(tool.name)} onCheckedChange={(checked) => keep(checked === true ? [...tools, tool.name] : tools.filter((name) => name !== tool.name))} />
      <span className="font-mono text-xs">{tool.name}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={tool.words}>
        {tool.words}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{tool.size > 0 ? aboutTokens(tool.size).toLocaleString("en-US") : ""}</span>
    </label>
  );
  return (
    <div role="group" aria-label={named(words)} className="flex flex-col text-sm">
      <div className="flex items-center gap-1.5 py-1">
        <button type="button" aria-expanded={open} aria-label={`Tools of ${words}`} className="rounded p-0.5 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50" onClick={() => setOpen(!open)}>
          <ChevronRight aria-hidden className={cn("size-4 transition-transform", open && "rotate-90")} />
        </button>
        <Checkbox
          aria-label={named(words)}
          className={PARTLY}
          checked={stateOf(on.length, every.length)}
          // Off: on with what it has to start with. Partly or all: off.
          onCheckedChange={() => keep(on.length === 0 ? server.defaults : [])}
        />
        <span className="whitespace-nowrap">{words}</span>
        <span className="truncate text-xs text-muted-foreground" title="What the tools that are on take of its program's context">
          {on.length === 0 ? "off" : `${on.length} of ${every.length} tools, about ${tokensText(on)} tokens`}
        </span>
      </div>
      {open &&
        server.groups.map((group) => {
          if (!group.label) return <div key="tools" className="flex flex-col">{group.tools.map(toolRow)}</div>;
          const groupOn = group.tools.filter((tool) => tools.includes(tool.name));
          const names = group.tools.map((tool) => tool.name);
          return (
            <div key={group.label} role="group" aria-label={group.label} className="ml-6 flex flex-col">
              <div className="flex items-center gap-1.5 py-0.5">
                <Checkbox
                  aria-label={named(`${words}, ${group.label}`)}
                  className={PARTLY}
                  checked={stateOf(groupOn.length, group.tools.length)}
                  // All on: off. Partly or none: all on.
                  onCheckedChange={() => keep(groupOn.length === group.tools.length ? tools.filter((name) => !names.includes(name)) : [...tools, ...names])}
                />
                <span className="font-medium">{group.label}</span>
                <span className="text-xs text-muted-foreground">
                  {groupOn.length} of {group.tools.length}
                </span>
              </div>
              {group.tools.map(toolRow)}
            </div>
          );
        })}
    </div>
  );
}
