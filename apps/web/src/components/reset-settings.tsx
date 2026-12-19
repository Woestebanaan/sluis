/**
 * Settings, Reset (PLAN.md milestone 26, "Reset", and M37): clears what sluis keeps on this
 * computer, the parts I pick or all of it, and sluis starts again without it
 * (apps/desktop/src/desktop.ts). A switch for each kind of data in the database, then for each of
 * the files in the data folder (core's reset.ts), then this window's choices; none takes another
 * along.
 * Only the desktop app offers it: Playwright's api has no reset route, so settings-page.tsx
 * doesn't list the section there. Each reset asks first, with the word typed, since nothing of it
 * comes back. Nothing in Jira or Azure DevOps changes.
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
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { useResetStatus, useTerminals } from "@/lib/queries";
import { clearResetDone, forgetWindowChoices, noteResetDone, readResetDone, waitForNextRun } from "@/lib/reset";

/** The part only the page can reset: what this window remembers by itself. */
const WINDOW = { label: "This window's choices", description: "The last view, panel widths, the chat panel and the like." };

/** The page's groups of parts, by where each is kept. */
const PLACES: { place: ResetPlace; title: string }[] = [
  { place: "database", title: "In the database" },
  { place: "files", title: "Files in the data folder" },
];

/** What's typed to go on. */
const CONFIRM_WORD = "reset";

/** What the dialog asks about: picked parts, or everything. */
type Asked = { kind: "parts"; parts: ResetPart[]; window: boolean } | { kind: "factory" };

const labelsOf = (asked: Asked): string[] =>
  asked.kind === "factory" ? [] : [...asked.parts.map((part) => RESET_PART_WORDS[part].label), ...(asked.window ? [WINDOW.label] : [])];

/** What the page that opens after the reset says, and where to go next. */
function doneText(asked: Asked): string {
  if (asked.kind === "factory") return "sluis is as on its first start. Connect Jira or Azure DevOps under Connections to begin.";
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
          {done.includes("under Secrets") && (
            <>
              {" "}
              <Link to="/settings" search={{ section: "secrets" }} className="underline underline-offset-4">
                Go to Secrets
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
          <p className="text-sm text-muted-foreground">sluis starts again without it, in a few seconds.</p>
        </div>
        {PLACES.map(({ place, title }) => (
          <PartGroup key={place} title={title}>
            {RESET_PARTS.filter((part) => RESET_PART_WORDS[part].place === place).map((part) => (
              <PartSwitch
                key={part}
                {...RESET_PART_WORDS[part]}
                checked={parts.includes(part)}
                onChange={(on) => setParts((before) => RESET_PARTS.filter((one) => (one === part ? on : before.includes(one))))}
              />
            ))}
          </PartGroup>
        ))}
        <PartGroup title="This window">
          <PartSwitch {...WINDOW} checked={windowChoices} onChange={setWindowChoices} />
        </PartGroup>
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
            Everything above, and sluis's data folder made new: sluis is as on its first start. Other files you put in that folder stay.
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

function PartSwitch({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <li className="flex min-h-11 items-start justify-between gap-3 py-2">
      <label htmlFor={id} className="flex min-w-0 flex-col">
        <span className="text-sm">{label}</span>
        <span className="text-xs text-muted-foreground">{description}</span>
      </label>
      <Switch id={id} className="mt-0.5" checked={checked} onCheckedChange={onChange} />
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
              ? "Everything sluis keeps on this computer goes: work items, drafts and applied changes, duplicates, chats, terminals, the jobs' history, every secret, settings.jsonc, memories.jsonc, the skills and this window's choices. The data folder is made new, with new keys, and the copy kept before the last update goes too. The folders the MCP servers worked in, beside it, stay: empty one from its server's row under MCP servers first."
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
        {!factory && asked.parts.includes("secrets") && <p className="text-sm">The copy of the data folder kept before the last update goes too: it holds the secrets, with the keys that open them.</p>}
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
