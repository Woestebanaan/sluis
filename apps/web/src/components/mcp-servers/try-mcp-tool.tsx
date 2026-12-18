/**
 * Try it on a server's row of Settings › AI › MCP servers (PLAN.md M32, "What fails"; issue #19): one
 * call of a tool I choose, with what I write for it, to see that a call works before an agent
 * makes one: "Running" says the server answered, not that its browser opens.
 *
 * Any tool the last look saw can be tried, on or not, and trying switches nothing on. It's my
 * click in the app's own window, and what the tool does is the server's (CLAUDE.md, hard rule 3).
 * The call goes through the api (`POST /api/mcp-servers/:name/try`), which starts the server as
 * a look does, and is kept in the list of calls as mine, with what was sent and never what came
 * back. What came back shows here as the tool said it, up to 20,000 characters, with sluis's words
 * above it when an answer that it failed says what the server was started without (issue #18).
 */
import { MCP_TRY_SHOWN_CHARS, mcpExampleInput, mcpInputFields, type McpServerView, type McpTryAnswer } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Loader2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys } from "@/lib/queries";

const number = (value: number) => value.toLocaleString("en-US");
const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** What's written for the tool, read as its input: an object, or why it isn't one. */
function inputOf(text: string): { input: Record<string, unknown> } | { problem: string } {
  let read: unknown;
  try {
    read = JSON.parse(text.trim() === "" ? "{}" : text);
  } catch {
    return { problem: "That isn't valid JSON. Write the input as an object, such as { \"url\": \"https://example.com\" }." };
  }
  if (typeof read !== "object" || read === null || Array.isArray(read)) return { problem: "The input is an object, in { }." };
  return { input: read as Record<string, unknown> };
}

const exampleText = (tool: McpServerView["tools"][number] | undefined) => JSON.stringify(tool?.inputSchema ? mcpExampleInput(tool.inputSchema) : {}, null, 2);

export function TryMcpTool({ server, open, onOpenChange }: { server: McpServerView; open: boolean; onOpenChange: (open: boolean) => void }) {
  const client = useQueryClient();
  // The tools the last look saw: one switched on in the file and never looked at has nothing to try with.
  const tools = server.tools.filter((tool) => tool.inputSchema && !tool.gone);
  const [name, setName] = useState(tools[0]?.name ?? "");
  const tool = tools.find((one) => one.name === name);
  const [text, setText] = useState(() => exampleText(tool));
  const read = inputOf(text);
  const call = useMutation({
    mutationFn: (input: Record<string, unknown>) => api.tryMcpTool(server.name, name, input),
    // The list after it: the call is in it, and how the server is now.
    onSuccess: (answer: McpTryAnswer) => client.setQueryData(queryKeys.mcpServers, answer.view),
  });
  const fields = tool?.inputSchema ? mcpInputFields(tool.inputSchema) : [];
  const answer = call.data;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) call.reset();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Try one of {server.name}&apos;s tools</DialogTitle>
          <DialogDescription>One call, as an agent makes it, to see what comes back. It switches nothing on, and it&apos;s listed with the calls as yours.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="try-tool">Tool</Label>
          <Select
            value={name}
            onValueChange={(next) => {
              setName(next);
              setText(exampleText(tools.find((one) => one.name === next)));
              call.reset();
            }}
          >
            <SelectTrigger id="try-tool" className="w-full font-mono">
              <SelectValue placeholder="Choose a tool" />
            </SelectTrigger>
            <SelectContent>
              {tools.map((one) => (
                <SelectItem key={one.name} value={one.name} className="font-mono">
                  {one.name}
                  {one.on ? "" : " (off)"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {tool && (
            <p className="text-xs text-muted-foreground">
              {tool.description || "It says nothing of itself."}
              {tool.destructive && (
                <span className="text-amber-700 dark:text-amber-400"> The server says it may change or remove things.</span>
              )}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="try-input">What it gets</Label>
          <Textarea
            id="try-input"
            className="h-28 font-mono md:text-xs"
            value={text}
            spellCheck={false}
            onChange={(event) => {
              call.reset();
              setText(event.target.value);
            }}
          />
          {fields.length > 0 && (
            <ul aria-label="What it takes" className="flex flex-col gap-0.5 text-xs text-muted-foreground">
              {fields.map((field) => (
                <li key={field.name} className="break-words">
                  <span className="font-mono text-foreground">{field.name}</span> <span className="font-mono">{field.type}</span>
                  {field.required ? ", needed" : ""}
                  {field.description ? `: ${field.description}` : ""}
                </li>
              ))}
            </ul>
          )}
          {"problem" in read && (
            <p role="alert" className="text-sm text-destructive">
              {read.problem}
            </p>
          )}
        </div>
        {call.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(call.error)}
          </p>
        )}
        {answer && (
          <section aria-label="What came back" className="flex flex-col gap-1.5">
            {answer.answer.kind === "problem" ? (
              <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                <span className="break-words">
                  The call failed after {seconds(answer.ms)}: {answer.answer.problem}
                </span>
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {answer.answer.failed ? <Badge variant="destructive">It says it failed</Badge> : <Badge variant="secondary">It answered</Badge>}
                  <span className="text-muted-foreground">
                    {number(answer.answer.chars)} characters in {seconds(answer.ms)}
                    {answer.answer.chars > MCP_TRY_SHOWN_CHARS ? `, the first ${number(MCP_TRY_SHOWN_CHARS)} shown` : ""}
                  </span>
                </div>
                {answer.answer.hint && (
                  <p className="flex items-start gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    <span className="break-words">{answer.answer.hint}</span>
                  </p>
                )}
                <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs break-words whitespace-pre-wrap">{answer.answer.text === "" ? "(nothing)" : answer.answer.text}</pre>
              </>
            )}
          </section>
        )}
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-xs text-muted-foreground">sluis starts it if it isn&apos;t running. A call has 60 seconds.</span>
          <span className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="button" disabled={!tool || "problem" in read || call.isPending} onClick={() => "input" in read && call.mutate(read.input)}>
              {call.isPending && <Loader2 className="animate-spin" />}
              Call it
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
