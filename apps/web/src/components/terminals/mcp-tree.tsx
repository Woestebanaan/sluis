/**
 * The tree of an MCP server sluis passes through to a terminal (PLAN.md M31, "sluis's MCP server
 * in a terminal"): the server, its groups and each tool, a checkbox on each, with what the tools
 * that are on take of the program's context. A server is on while one of its tools is. Used on
 * a kind in Settings › Terminals and for one start in New terminal.
 *
 * A prototype (2026-12-14), shown before it's built through: the tools ticked here are kept in
 * the page alone, not yet saved with the kind or sent with a start, and the server offers all of
 * its tools whatever is ticked. The server's checkbox is what's saved, as the switch was.
 */
import { aboutTokens, TERMINAL_MCP_TOOLS, TERMINAL_MCP_WORDS, type TerminalMcpServer, type TerminalMcpTool } from "@planner/core";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";

/** The tools a server has on when it's switched on, and none when it isn't. */
export const defaultMcpTools = (server: TerminalMcpServer): string[] =>
  TERMINAL_MCP_TOOLS[server].flatMap((group) => group.tools.filter((tool) => tool.byDefault).map((tool) => tool.name));

const tokensText = (tools: TerminalMcpTool[]) => aboutTokens(tools.reduce((sum, tool) => sum + tool.size, 0)).toLocaleString("en-US");

/** All, some or none: a checkbox that's partly on is lighter, with the count beside it saying how much. */
const stateOf = (on: number, of: number): boolean | "indeterminate" => (on === 0 ? false : on === of ? true : "indeterminate");
const PARTLY = "data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary/45 data-[state=indeterminate]:text-primary-foreground";

export function McpTree({ server, tools, onChange, label = "" }: { server: TerminalMcpServer; tools: string[]; onChange: (tools: string[]) => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const groups = TERMINAL_MCP_TOOLS[server];
  const every = groups.flatMap((group) => group.tools);
  const on = every.filter((tool) => tools.includes(tool.name));
  const words = TERMINAL_MCP_WORDS[server].label;
  const named = (what: string) => (label ? `${label}: ${what}` : what);
  const keep = (names: string[]) => onChange(every.map((tool) => tool.name).filter((name) => names.includes(name)));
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
          onCheckedChange={() => keep(on.length === 0 ? defaultMcpTools(server) : [])}
        />
        <span className="whitespace-nowrap">{words}</span>
        <span className="truncate text-xs text-muted-foreground" title="What the tools that are on take of its program's context">
          {on.length === 0 ? "off" : `${on.length} of ${every.length} tools, about ${tokensText(on)} tokens`}
        </span>
      </div>
      {open &&
        groups.map((group) => {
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
              {group.tools.map((tool) => (
                <label key={tool.name} className="ml-6 flex min-w-0 items-center gap-2 py-0.5">
                  <Checkbox aria-label={named(tool.name)} checked={tools.includes(tool.name)} onCheckedChange={(checked) => keep(checked === true ? [...tools, tool.name] : tools.filter((name) => name !== tool.name))} />
                  <span className="font-mono text-xs">{tool.name}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={tool.words}>
                    {tool.words}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{aboutTokens(tool.size).toLocaleString("en-US")}</span>
                </label>
              ))}
            </div>
          );
        })}
    </div>
  );
}
