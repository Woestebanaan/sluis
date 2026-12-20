/**
 * Reset, in Settings › About (PLAN.md milestone 26, "Reset", and M37; a section of its own until
 * 2026-12-19): clears what sluis keeps on this computer, the parts I pick or all of it, and sluis
 * starts again without it (apps/desktop/src/desktop.ts). About has a row with a button, which
 * opens one dialog with every switch: one for each kind of data in the database, then for each of
 * the files in the data folder (core's reset.ts), then this window's choices; none takes another
 * along. Factory reset is the last, and it's all of them and the folder made new, so the others
 * show on with it. The word is typed in the same dialog, since nothing of it comes back. After it,
 * About opens afresh and says what was reset.
 *
 * Only the desktop app offers it: Playwright's api has no reset route, so the row isn't there.
 * Nothing in Jira, Azure DevOps or GitHub changes.
 *
 * A reset that takes the terminals' list (a factory reset, or Terminals picked) says which are
 * still on their clusters, and removes them first when I say so (PLAN.md M31, "At a reset"):
 * after it, sluis no longer knows them. kubectl's files aren't touched.
 */
import { Link } from "@tanstack/react-router";
import { RESET_PART_WORDS, RESET_PARTS, terminalIsThere, type ResetPart, type ResetPlace, type ResetRequest, type Terminal } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useResetStatus, useTerminals } from "@/lib/queries";
import { clearResetDone, forgetWindowChoices, noteResetDone, readResetDone, waitForNextRun } from "@/lib/reset";

/** Everything, and the folder itself: no part of the list, since it takes more than all of them. */
const FACTORY = { label: "Factory reset", description: "Everything above, and the data folder made new: sluis is as on its first start. Other files you put in that folder stay." };

/** The part only the page can reset: what this window remembers by itself. */
const WINDOW = { label: "This window's choices", description: "The last view, panel widths, the chat panel and the like." };

/** The dialog's groups of parts, by where each is kept. */
const PLACES: { place: ResetPlace; title: string }[] = [
  { place: "database", title: "In the database" },
  { place: "files", title: "Files in the data folder" },
];

/** What's typed to go on. */
const CONFIRM_WORD = "reset";

/** What's reset: picked parts, or everything. */
type Asked = { kind: "parts"; parts: ResetPart[]; window: boolean } | { kind: "factory" };

const labelsOf = (asked: Asked): string[] =>
  asked.kind === "factory" ? [] : [...asked.parts.map((part) => RESET_PART_WORDS[part].label), ...(asked.window ? [WINDOW.label] : [])];

/** What the page that opens after the reset says, and where to go next. */
function doneText(asked: Asked): string {
  if (asked.kind === "factory") return "sluis is as on its first start. Connect Jira, Azure DevOps or GitHub under Connections to begin.";
  const next = [
    ...(asked.parts.includes("settings") ? ["Connect your tools again under Connections."] : []),
    ...(asked.parts.includes("variables") && !asked.parts.includes("settings") ? ["Add the variables your settings name again under Variables."] : []),
    ...(asked.parts.includes("secrets") ? ["Save your tokens and keys again under Secrets."] : []),
  ];
  return [`Reset: ${labelsOf(asked).join(", ")}.`, ...next].join(" ");
}

/** Removes each terminal from its cluster, and says which couldn't be: the reset doesn't go on then. */
async function removeTerminals(terminals: readonly Terminal[]): Promise<void> {
  const failed: string[] = [];
  for (const terminal of terminals) await api.removeTerminal(terminal.id, false).catch((error: unknown) => void failed.push(errorMessage(error)));
  if (failed.length > 0) throw new Error(`${failed.length === 1 ? "A terminal" : `${failed.length} terminals`} couldn't be removed, so nothing was reset. ${failed[0] ?? ""} Leave them on their clusters to reset anyway.`);
}

/** Asks for the reset, waits for sluis to start again without it, then opens About afresh. */
async function runReset(asked: Asked): Promise<void> {
  const request: ResetRequest | undefined = asked.kind === "factory" ? { kind: "factory" } : asked.parts.length > 0 ? { kind: "parts", parts: asked.parts } : undefined;
  if (request) {
    const ended = await api.reset(request);
    await waitForNextRun(ended.run, { status: api.resetStatus });
  }
  if (asked.kind === "factory" || asked.window) forgetWindowChoices();
  noteResetDone(doneText(asked));
  // A page load, not a navigation: nothing the page held from before the reset stays on screen.
  window.location.replace("/settings?section=about");
}

/** What was reset, once, on top of About as it opens after it, and where to go next. */
export function ResetDone() {
  // Said once: the note is read when About opens and forgotten right after.
  const [done] = useState(readResetDone);
  useEffect(() => clearResetDone(), []);
  if (!done) return null;
  return (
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
      {done.includes("under Secrets") && (
        <>
          {" "}
          <Link to="/settings" search={{ section: "secrets" }} className="underline underline-offset-4">
            Go to Secrets
          </Link>
        </>
      )}
    </p>
  );
}

/** About's row: the button that opens the dialog. Not there in a sluis that has no reset. */
export function ResetRow() {
  const offered = useResetStatus().isSuccess;
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!offered) return null;
  return (
    <>
      <dt className="text-muted-foreground">Reset</dt>
      <dd className="flex flex-col items-start gap-1">
        <Button type="button" variant="outline" size="sm" aria-describedby={id} onClick={() => setOpen(true)}>
          <RotateCcw />
          Reset…
        </Button>
        <p id={id} className="text-xs text-muted-foreground">
          Clear what sluis keeps on this computer: what you pick, or all of it.
        </p>
        {open && <ResetDialog onClose={() => setOpen(false)} />}
      </dd>
    </>
  );
}

function PartGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <h4 id={id} className="text-xs font-medium text-muted-foreground">
        {title}
      </h4>
      <ul aria-labelledby={id} className="flex flex-col divide-y rounded-lg border px-3">
        {children}
      </ul>
    </div>
  );
}

function PartSwitch({ label, description, checked, disabled, onChange }: { label: string; description: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <li className="flex min-h-11 items-start justify-between gap-3 py-2">
      <label htmlFor={id} className="flex min-w-0 flex-col">
        <span className="text-sm">{label}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </label>
      <Switch id={id} className="mt-0.5" checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </li>
  );
}

/** Every switch, and the word to type. Goes on only with something picked and the word typed; while sluis starts again it can't be closed. */
function ResetDialog({ onClose }: { onClose: () => void }) {
  const [parts, setParts] = useState<ResetPart[]>([]);
  const [windowChoices, setWindowChoices] = useState(false);
  const [factory, setFactory] = useState(false);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const asked: Asked = factory ? { kind: "factory" } : { kind: "parts", parts, window: windowChoices };
  const picked = factory || windowChoices || parts.length > 0;
  // The terminals still on their clusters, when this reset takes the list of them.
  const takesTerminals = factory || parts.includes("terminals");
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
  const ready = picked && typed.trim().toLowerCase() === CONFIRM_WORD;

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-xl"
        showCloseButton={!busy}
        onEscapeKeyDown={(event) => busy && event.preventDefault()}
        onPointerDownOutside={(event) => busy && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Reset sluis</DialogTitle>
          <DialogDescription>What you switch on goes, and sluis starts again without it. Nothing of it comes back. Nothing changes in Jira, Azure DevOps or GitHub.</DialogDescription>
        </DialogHeader>
        {/* The switches scroll; what's asked stays in sight under them. */}
        <div className="-mx-6 flex min-h-24 flex-col gap-4 overflow-y-auto border-y px-6 py-4">
          {PLACES.map(({ place, title }) => (
            <PartGroup key={place} title={title}>
              {RESET_PARTS.filter((part) => RESET_PART_WORDS[part].place === place).map((part) => (
                <PartSwitch
                  key={part}
                  {...RESET_PART_WORDS[part]}
                  checked={factory || parts.includes(part)}
                  disabled={factory || busy}
                  onChange={(on) => setParts((before) => RESET_PARTS.filter((one) => (one === part ? on : before.includes(one))))}
                />
              ))}
            </PartGroup>
          ))}
          <PartGroup title="This window">
            <PartSwitch {...WINDOW} checked={factory || windowChoices} disabled={factory || busy} onChange={setWindowChoices} />
          </PartGroup>
          <PartGroup title="Everything">
            <PartSwitch {...FACTORY} checked={factory} disabled={busy} onChange={setFactory} />
          </PartGroup>
        </div>
        {(factory || parts.includes("secrets")) && (
          <p className="text-sm">
            The copy of the data folder kept before the last update goes too: it holds the secrets, with the keys that open them.
            {factory && " The folders the MCP servers worked in, beside the data folder, stay: empty one from its server's row under MCP servers first."}
          </p>
        )}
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
              if (ready) reset.mutate();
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
          <Button type="submit" form={`${inputId}-form`} variant="destructive" disabled={!ready || busy}>
            {busy ? "Resetting…" : factory ? "Factory reset" : "Reset"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
