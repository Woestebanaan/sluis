/**
 * Add and Change on Settings › AI › MCP servers (PLAN.md M32, "On the Settings page"): a config pasted
 * as other programs keep it, or written, and what sluis reads in it before anything is saved
 * (core's mcp-paste.ts). Every value of a server's env and headers is kept as a secret unless I
 * say it's plain (my "ok", 2026-12-14): Add saves it under Secrets, for reading, and names it in
 * the line, so no key is written in settings.jsonc (CLAUDE.md, hard rule 7). A value goes to the
 * api with Add, and nothing sends it back.
 *
 * A change shows the server's line as a config again, with its secrets by name; its name stays.
 */
import { pastedConfigOf, pastedLine, pastedValueKey, readPastedMcpServers, type McpServer, type PastedChoices, type PastedMcpServer } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, TriangleAlert } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys, useSecrets } from "@/lib/queries";

/** A server's command or address, as one line. */
export const howText = (line: McpServer): string => (line.command !== undefined ? [line.command, ...(line.args ?? [])].join(" ") : (line.url ?? ""));

const EXAMPLE = `{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": ["@playwright/mcp@0.0.87"]
    }
  }
}`;

/** A value that holds a key, shown with its first characters only. */
const hidden = (value: string): string => (value.length <= 6 ? "•".repeat(value.length) : `${value.slice(0, 3)}${"•".repeat(Math.min(12, value.length - 3))}`);

/** A server's values of env and headers, in columns every row shares: the name, the value, and whether it's kept as a secret, under which name. */
function PastedValues({ server, choices, onChoose }: { server: PastedMcpServer; choices: PastedChoices; onChoose: (key: string, choice: { secret: string } | "plain") => void }) {
  if (server.values.length === 0) return null;
  return (
    <ul className="grid grid-cols-[max-content_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-xs">
      {server.values.map((value) => {
        const key = pastedValueKey(value);
        const choice = value.secret ? (choices[key] ?? { secret: value.secret }) : "plain";
        const secret = choice !== "plain";
        return (
          <li key={key} className="col-span-full grid min-h-7 grid-cols-subgrid items-center">
            <span>
              <span className="font-mono">{value.key}</span> <span className="text-muted-foreground">{value.part === "env" ? "in env" : "a header"}</span>
            </span>
            <span className="truncate font-mono text-muted-foreground">{value.value === "" ? "(empty)" : secret ? hidden(value.value) : value.value}</span>
            {value.secret ? (
              <span className="flex items-center gap-1.5">
                <label className="flex items-center gap-1.5">
                  <Checkbox aria-label={`Keep ${value.key} as a secret`} checked={secret} onCheckedChange={(checked) => onChoose(key, checked === true ? { secret: value.secret ?? "" } : "plain")} />
                  <span>{secret ? "A secret, saved as" : "Not a secret: written as it is"}</span>
                </label>
                {choice !== "plain" && (
                  <Input aria-label={`The secret's name for ${value.key}`} className="h-7 w-40 font-mono text-xs md:text-xs" value={choice.secret} spellCheck={false} onChange={(event) => onChoose(key, { secret: event.target.value })} />
                )}
              </span>
            ) : (
              <span className="text-muted-foreground">{value.value === "" ? "" : "Names a secret already"}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Lines({ lines, tone, icon }: { lines: readonly string[]; tone: string; icon?: ReactNode }) {
  if (lines.length === 0) return null;
  return (
    <ul className={`flex flex-col gap-0.5 text-xs ${tone}`}>
      {lines.map((line) => (
        <li key={line} className="flex items-start gap-1.5">
          {icon}
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The dialog. `server`: a change of that one, shown as a config; without it, Add. `names`: the
 * servers there are, which an added one may not take.
 */
export function AddMcpServers({ open, onOpenChange, names, server }: { open: boolean; onOpenChange: (open: boolean) => void; names: readonly string[]; server?: { name: string; line: McpServer } }) {
  const [text, setText] = useState(server ? pastedConfigOf(server.name, server.line) : "");
  const [choices, setChoices] = useState<Record<string, PastedChoices>>({});
  // A name some setting uses already, saved or not, isn't proposed again.
  const saved = useSecrets().data?.secrets.map((secret) => secret.name);
  const client = useQueryClient();
  const others = server ? names.filter((name) => name !== server.name) : names;
  const read = useMemo(() => readPastedMcpServers(text, { names: others, secrets: saved ?? [] }), [text, others.join("\n"), (saved ?? []).join("\n")]);
  const servers = "servers" in read ? read.servers : [];
  const lines = servers.map((pasted) => ({ pasted, ...pastedLine(pasted, choices[pasted.name] ?? {}) }));
  const problems = lines.flatMap((line) => line.problems);
  const renamed = server !== undefined && servers.length > 0 && (servers.length !== 1 || servers[0]!.name !== server.name);

  const save = useMutation({
    mutationFn: () => {
      const input = { servers: Object.fromEntries(lines.map((line) => [line.pasted.name, line.line])), secrets: lines.flatMap((line) => line.secrets) };
      return server ? api.changeMcpServer(server.name, input) : api.addMcpServers(input);
    },
    onSuccess: (view) => {
      client.setQueryData(queryKeys.mcpServers, view);
      void client.invalidateQueries({ queryKey: queryKeys.settings });
      onOpenChange(false);
      setText("");
      setChoices({});
    },
  });

  const choose = (name: string) => (key: string, choice: { secret: string } | "plain") => {
    save.reset();
    setChoices((before) => ({ ...before, [name]: { ...before[name], [key]: choice } }));
  };
  const count = servers.length;
  const ready = count > 0 && problems.length === 0 && !renamed;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) save.reset();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{server ? `Change ${server.name}` : "Add MCP servers"}</DialogTitle>
          <DialogDescription>
            {server
              ? "Its line as a config. A secret stays named as ${secret:name}; a new value in env or headers is kept as a secret too."
              : "Paste a config as other programs take it, or write one: a name to a command with its arguments, or to an address."}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label="The config"
          className="h-56 font-mono md:text-xs"
          value={text}
          placeholder={EXAMPLE}
          spellCheck={false}
          onChange={(event) => {
            save.reset();
            setText(event.target.value);
          }}
        />
        {"problem" in read && text.trim() !== "" && (
          <p role="alert" className="text-sm text-destructive">
            {read.problem}
          </p>
        )}
        {count > 0 && (
          <div className="flex flex-col gap-2 text-sm">
            <span className="font-medium">What sluis reads in it</span>
            <ul className="flex flex-col gap-2">
              {lines.map(({ pasted, problems: own }) => (
                <li key={pasted.name} aria-label={pasted.name} className="flex flex-col gap-1.5 rounded-md border p-2.5">
                  <span className="min-w-0 break-words">
                    <span className="font-mono font-medium">{pasted.name}</span>{" "}
                    <span className="text-muted-foreground">{typeof pasted.line.url === "string" ? "sluis reaches" : "sluis starts"}</span>{" "}
                    <span className="font-mono text-xs">{howText(pasted.line as McpServer)}</span>
                  </span>
                  <PastedValues server={pasted} choices={choices[pasted.name] ?? {}} onChoose={choose(pasted.name)} />
                  <Lines lines={pasted.warnings} tone="text-amber-700 dark:text-amber-400" icon={<TriangleAlert className="mt-0.5 size-3.5 shrink-0" />} />
                  <Lines lines={pasted.leftOut} tone="text-muted-foreground" />
                  <Lines lines={own} tone="text-destructive" icon={<CircleAlert className="mt-0.5 size-3.5 shrink-0" />} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {renamed && (
          <p role="alert" className="text-sm text-destructive">
            A change is of {server.name} alone. To give a server another name, remove it and add it again.
          </p>
        )}
        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(save.error)}
          </p>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">{server ? "Its tools stay as they are. sluis starts it again with the new line." : "Every tool of a new server starts off. sluis starts it when you look at its tools."}</span>
          <span className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
              {save.isPending && <Loader2 className="animate-spin" />}
              {server ? "Save" : count > 1 ? `Add ${count} servers` : "Add the server"}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
