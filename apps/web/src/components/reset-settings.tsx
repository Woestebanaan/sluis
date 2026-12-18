/**
 * Settings, Reset (PLAN.md milestone 26, "Reset"): clears what sluis keeps on this computer, the
 * parts I pick or all of it, and sluis starts again without it (apps/desktop/src/desktop.ts).
 * Only the desktop app offers it: Playwright's api has no reset route, so settings-page.tsx
 * doesn't list the section there. Each reset asks first, with the word typed, since nothing of it
 * comes back. Nothing in Jira or Azure DevOps changes.
 *
 * A reset that takes the terminals' list (a factory reset, or Terminals picked) says which are
 * still on their clusters, and removes them first when I say so (PLAN.md M31, "At a reset"):
 * after it, sluis no longer knows them. kubectl's files aren't touched.
 */
import { Link } from "@tanstack/react-router";
import { RESET_PART_WORDS, RESET_PARTS, resetPartTakenBy, terminalIsThere, withResetPart, type ResetPart, type ResetRequest, type Terminal } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useResetStatus, useTerminals } from "@/lib/queries";
import { clearResetDone, forgetWindowChoices, noteResetDone, readResetDone, waitForNextRun } from "@/lib/reset";

/** The part only the page can reset: what this window remembers by itself. */
const WINDOW = {
  label: "This window's choices",
  description: "What this window remembers by itself: the last view, panel widths, how the Planning view counts days, the chat panel and the like.",
};

/** What's typed to go on. */
const CONFIRM_WORD = "reset";

/** What the dialog asks about: picked parts, or everything. */
type Asked = { kind: "parts"; parts: ResetPart[]; window: boolean } | { kind: "factory" };

const labelsOf = (asked: Asked): string[] =>
  asked.kind === "factory" ? [] : [...asked.parts.map((part) => RESET_PART_WORDS[part].label), ...(asked.window ? [WINDOW.label] : [])];

/** What the page that opens after the reset says. */
function doneText(asked: Asked): string {
  if (asked.kind === "factory") return "sluis is as on its first start. Connect Jira or Azure DevOps under Connections to begin.";
  const labels = labelsOf(asked);
  const reconnect = asked.parts.includes("connections") ? " Connect your tools again under Connections." : "";
  return `Reset: ${labels.join(", ")}.${reconnect}`;
}

/** Removes each terminal from its cluster, and says which couldn't be: the reset doesn't go on then. */
async function removeTerminals(terminals: readonly Terminal[]): Promise<void> {
  const failed: string[] = [];
  for (const terminal of terminals) await api.removeTerminal(terminal.id, false).catch((error: unknown) => void failed.push(errorMessage(error)));
  if (failed.length > 0) throw new Error(`${failed.length === 1 ? "A terminal" : `${failed.length} terminals`} couldn't be removed, so nothing was reset. ${failed[0] ?? ""} Leave them on their clusters to reset anyway.`);
}

/** Asks for the reset, waits for sluis to start again without it, then opens this section afresh. */
async function runReset(asked: Asked): Promise<void> {
  const request: ResetRequest | undefined = asked.kind === "factory" ? { kind: "factory" } : asked.parts.length > 0 ? { kind: "parts", parts: asked.parts } : undefined;
  if (request) {
    const ended = await api.reset(request);
    await waitForNextRun(ended.run, { status: api.resetStatus });
  }
  if (asked.kind === "factory" || asked.window) forgetWindowChoices();
  noteResetDone(doneText(asked));
  // A page load, not a navigation: nothing the page held from before the reset stays on screen.
  window.location.replace("/settings?section=reset");
}

export function ResetSettings() {
  const status = useResetStatus();
  const [parts, setParts] = useState<ResetPart[]>([]);
  const [windowChoices, setWindowChoices] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  // Said once: the note is read when the section opens and forgotten right after.
  const [done] = useState(readResetDone);
  useEffect(() => clearResetDone(), []);

  if (status.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!status.data) {
    return <Problem text="This sluis has no Reset: only the desktop app clears what it keeps, from its own window." />;
  }
  const nothingPicked = parts.length === 0 && !windowChoices;

  return (
    <div className="flex flex-col gap-4">
      {done && (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm">
          {done}
          {done.includes("under Connections") && (
            <>
              {" "}
              <Link to="/settings" className="underline underline-offset-4">
                Go to Connections
              </Link>
            </>
          )}
        </p>
      )}
      <section aria-labelledby="reset-parts" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="reset-parts" className="text-sm font-medium">
            Reset what you pick
          </h3>
          <p className="text-sm text-muted-foreground">sluis starts again without it, which takes a few seconds, longer while a sync finishes. Nothing in Jira or Azure DevOps changes.</p>
        </div>
        <ul className="flex flex-col divide-y rounded-lg border px-3">
          {RESET_PARTS.map((part) => {
            const takenBy = resetPartTakenBy(parts, part);
            return (
              <PartSwitch
                key={part}
                {...RESET_PART_WORDS[part]}
                note={takenBy ? `Goes with ${RESET_PART_WORDS[takenBy].label}.` : undefined}
                checked={parts.includes(part)}
                disabled={takenBy !== undefined}
                onChange={(on) => setParts((before) => withResetPart(before, part, on))}
              />
            );
          })}
          <PartSwitch {...WINDOW} checked={windowChoices} disabled={false} onChange={setWindowChoices} />
        </ul>
        <div className="flex justify-end">
          <Button variant="destructive" size="sm" disabled={nothingPicked} onClick={() => setAsked({ kind: "parts", parts, window: windowChoices })}>
            <RotateCcw />
            Reset…
          </Button>
        </div>
      </section>
      <Separator />
      <section aria-labelledby="reset-factory" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="reset-factory" className="text-sm font-medium">
            Factory reset
          </h3>
          <p className="text-sm text-muted-foreground">
            Everything above, with new keys, and sluis's data folder made new: sluis is as on its first start. Other files you put in that folder stay.
          </p>
        </div>
        <div className="flex justify-end">
          <Button variant="destructive" size="sm" onClick={() => setAsked({ kind: "factory" })}>
            <RotateCcw />
            Factory reset…
          </Button>
        </div>
      </section>
      {asked && <ConfirmReset asked={asked} onClose={() => setAsked(null)} />}
    </div>
  );
}

function PartSwitch({ label, description, note, checked, disabled, onChange }: { label: string; description: string; note?: string | undefined; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <li className="flex min-h-11 items-start justify-between gap-3 py-2">
      <label htmlFor={id} className="flex min-w-0 flex-col">
        <span className="text-sm">{label}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
        {note && <span className="text-xs text-muted-foreground italic">{note}</span>}
      </label>
      <Switch id={id} className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </li>
  );
}

/** Says what goes, and goes on only once the word is typed. While sluis starts again it can't be closed. */
function ConfirmReset({ asked, onClose }: { asked: Asked; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const factory = asked.kind === "factory";
  // The terminals still on their clusters, when this reset takes the list of them.
  const takesTerminals = factory || asked.parts.includes("terminals");
  const there = (useTerminals({ evenWhenOff: true }).data?.terminals ?? []).filter((terminal) => terminalIsThere(terminal.state));
  const [removeFirst, setRemoveFirst] = useState(true);
  const removing = takesTerminals && there.length > 0 && removeFirst;
  const reset = useMutation({
    mutationFn: async () => {
      if (removing) await removeTerminals(there);
      await runReset(asked);
    },
  });
  const busy = reset.isPending || reset.isSuccess;
  const confirmed = typed.trim().toLowerCase() === CONFIRM_WORD;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showCloseButton={!busy} onEscapeKeyDown={(event) => busy && event.preventDefault()} onPointerDownOutside={(event) => busy && event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{factory ? "Factory reset?" : "Reset these?"}</DialogTitle>
          <DialogDescription>
            {factory
              ? "Everything sluis keeps on this computer goes: connections and tokens, AI and its models, work items, drafts and applied changes, duplicates, chats, the background jobs and this window's choices. The data folder is made new, with new keys, and the copy kept before the last update goes too. The folders the MCP servers worked in, beside it, stay: empty one from its server's row under MCP servers first."
              : "These go, and sluis starts again without them:"}
          </DialogDescription>
        </DialogHeader>
        {!factory && (
          <ul className="list-disc pl-5 text-sm">
            {labelsOf(asked).map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        )}
        <p className="text-sm">Nothing of it comes back. Nothing changes in Jira or Azure DevOps.</p>
        {takesTerminals && there.length > 0 && (
          <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
            <label htmlFor={`${inputId}-terminals`} className="flex min-w-0 flex-col text-sm">
              <span>
                Remove {there.length === 1 ? "the terminal" : `the ${there.length} terminals`} still on {[...new Set(there.map((terminal) => terminal.context))].join(", ")} first
              </span>
              <span className="text-xs text-muted-foreground">
                {removeFirst ? "With every file in them." : `Left, ${there.length === 1 ? "it runs" : "they run"} on and sluis no longer knows ${there.length === 1 ? "it" : "them"}; each goes some hours after its program ends.`}
              </span>
            </label>
            <Switch id={`${inputId}-terminals`} className="mt-0.5" checked={removeFirst} disabled={busy} onCheckedChange={setRemoveFirst} />
          </div>
        )}
        {busy ? (
          <p role="status" className="text-sm text-muted-foreground">
            Resetting… sluis stops, clears what you picked and starts again. This page opens again when it's back.
          </p>
        ) : (
          <form
            id={`${inputId}-form`}
            className="flex flex-col gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmed) reset.mutate();
            }}
          >
            <Label htmlFor={inputId}>Type {CONFIRM_WORD} to go on</Label>
            <Input id={inputId} value={typed} autoComplete="off" spellCheck={false} className="md:text-sm" onChange={(event) => setTyped(event.target.value)} />
          </form>
        )}
        {reset.isError && <Problem text={errorMessage(reset.error, "The reset didn't start. Try again.")} />}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            Keep everything
          </Button>
          <Button type="submit" form={`${inputId}-form`} variant="destructive" disabled={!confirmed || busy}>
            {busy ? "Resetting…" : factory ? "Factory reset" : "Reset"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
