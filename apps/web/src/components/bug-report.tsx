/**
 * Report a bug (PLAN.md section 15, "Reporting a bug"): the top bar's small bug beside Sync
 * now, and the dialog it opens, also from the command menu's Report a bug (`startBugReport`).
 * A click takes a screenshot of the window first, before the dialog opens (lib/screenshot.ts: in
 * the app's own window the window as the system shows it, from the shell), and Retake closes the
 * dialog while it takes another. In the dialog I say what happened, and a drag on the screenshot,
 * where it shows, hides a part under a black box or marks the problem with a red frame
 * (screenshot-editor.tsx). Open GitHub issue form opens sluis's new-issue form in my
 * browser with the report filled in (lib/bug-report.ts; in the app's own window the shell hands
 * the link to my browser, main.rs's for_my_browser) and copies the screenshot, boxes burnt in,
 * in the same click, to paste into it; the button says so, and the dialog stays open with the
 * report as it was (issue #13). sluis sends nothing itself and holds no GitHub token. Closing the
 * dialog keeps what I wrote, the screenshot and its boxes for next time, and the bug in the top
 * bar has a yellow dot while it does; Discard starts a new one.
 */
import { useLocation } from "@tanstack/react-router";
import { Bug, Check, ChevronRight, Copy, ExternalLink, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Code } from "@/components/code";
import { ScreenshotEditor } from "@/components/screenshot-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EMPTY_REPORT, issueAddress, reportText, technicalDetails, type BugReportFields } from "@/lib/bug-report";
import { errorMessage } from "@/lib/format";
import { isMac, isTyping } from "@/lib/keys";
import { useMeta } from "@/lib/queries";
import { recentErrors } from "@/lib/recent-errors";
import { copyImage, copyText, takeScreenshot, withBoxes, type Screenshot as Taken } from "@/lib/screenshot";
import type { Box } from "@/lib/screenshot-boxes";
import { useSendKeys } from "@/lib/shortcuts";
import { titleBar } from "@/lib/title-bar";

/** The report's screenshot: none asked for yet in a new report, being taken, taken (with the boxes drawn on it), failed, or removed. */
type Shot =
  | { state: "new" }
  | { state: "taking" }
  | ({ state: "taken"; url: string; boxes: Box[] } & Taken)
  | { state: "failed"; reason: string }
  | { state: "removed" };

type TakenShot = Extract<Shot, { state: "taken" }>;

/** The top bar's bug, listening for the command menu. */
const listeners = new Set<() => void>();

/** Starts a bug report as the top bar's bug does, a screenshot of the window first: the command menu's Report a bug. */
export const startBugReport = (): void => {
  for (const listener of listeners) listener();
};

/** The top bar's bug and the report it opens, kept while the dialog is closed. */
export function BugReport() {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<BugReportFields>(EMPTY_REPORT);
  const [shot, setShot] = useState<Shot>({ state: "new" });
  // Only the newest screenshot asked for counts: a Discard while one is under way wins.
  const asked = useRef(0);

  // A screenshot's image is let go once another takes its place, and when the bar goes; not when only its boxes change.
  const url = shot.state === "taken" ? shot.url : undefined;
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  /** Takes a screenshot of the window as it shows now; the dialog isn't open while it does. */
  const take = async () => {
    const mine = ++asked.current;
    setShot({ state: "taking" });
    try {
      const taken = await takeScreenshot();
      if (mine === asked.current) setShot({ state: "taken", ...taken, url: URL.createObjectURL(taken.image), boxes: [] });
    } catch (error) {
      if (mine === asked.current) setShot({ state: "failed", reason: errorMessage(error, "The window couldn't be drawn.") });
    }
  };

  const openReport = async () => {
    if (shot.state === "taking") return;
    // A new report starts with the window as it is, before the dialog covers it; a kept one keeps its own.
    if (shot.state === "new") await take();
    setOpen(true);
  };

  /** Retake: the dialog steps aside while the window is taken again, then comes back. */
  const retake = async () => {
    setOpen(false);
    await take();
    setOpen(true);
  };

  // The command menu's Report a bug, with the report as it is when it's asked.
  const fromMenu = useEffectEvent(() => void openReport());
  useEffect(() => {
    const listener = () => fromMenu();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const discard = () => {
    asked.current++;
    setFields(EMPTY_REPORT);
    setShot({ state: "new" });
    setOpen(false);
  };

  const taking = shot.state === "taking";
  // A report is kept: something written, or a screenshot. Not while one is taken, so the dot isn't in it.
  const kept = !taking && (shot.state !== "new" || Object.values(fields).some((value) => value.trim() !== ""));
  const name = kept ? "Report a bug: yours is kept" : "Report a bug";
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          {/*
           * While it takes the screenshot it looks the same, since it's in the screenshot, and only
           * the pointer says so. aria-disabled, not disabled: a click then doesn't fall through to
           * the title bar's drag region (as in top-bar.tsx).
           */}
          <Button variant="ghost" size="icon-sm" className="relative text-muted-foreground title-bar:size-6 aria-busy:cursor-progress" onClick={() => void openReport()} aria-label={name} aria-busy={(taking && !open) || undefined} aria-disabled={(taking && !open) || undefined}>
            <Bug className="size-4 title-bar:size-3.5" />
            {/* Amber asks for attention, as a count on the menu does (nav-menu.tsx): a report waits to be sent or discarded. */}
            {kept && <span aria-hidden data-testid="bug-report-kept" className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-500 title-bar:top-0 title-bar:right-0" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {name}
        </TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && (
          <BugReportDialog
            fields={fields}
            setFields={setFields}
            shot={shot}
            take={() => void retake()}
            remove={() => setShot({ state: "removed" })}
            setBoxes={(boxes) => setShot((current) => (current.state === "taken" ? { ...current, boxes } : current))}
            discard={discard}
          />
        )}
      </Dialog>
    </>
  );
}

interface DialogProps {
  fields: BugReportFields;
  setFields: (change: (fields: BugReportFields) => BugReportFields) => void;
  shot: Shot;
  /** Takes the screenshot again, with the dialog out of the way. */
  take: () => void;
  remove: () => void;
  setBoxes: (boxes: Box[]) => void;
  /** Empties the report and closes it: Discard. */
  discard: () => void;
}

/** The screenshot as it leaves the window: the boxes burnt in. A promise, which the clipboard waits for inside the click. */
const finalImage = (shot: TakenShot) => withBoxes(shot.image, shot.boxes);

function BugReportDialog({ fields, setFields, shot, take, remove, setBoxes, discard }: DialogProps) {
  const { data: meta } = useMeta();
  const page = useLocation({ select: (location) => location.pathname });
  const happenedRef = useRef<HTMLTextAreaElement>(null);
  const linkRef = useRef<HTMLAnchorElement>(null);
  // What the last copy or the last open said, under the buttons.
  const [said, setSaid] = useState<{ text: string; problem: boolean } | null>(null);
  // Open GitHub issue form, said on the button for a moment: the form is open, and the screenshot copied when there is one.
  const [sent, setSent] = useState<"form" | "screenshot" | null>(null);
  useEffect(() => {
    if (!sent) return;
    const timeout = setTimeout(() => setSent(null), 4000);
    return () => clearTimeout(timeout);
  }, [sent]);

  const details = technicalDetails({
    about: __SLUIS_ABOUT__,
    window: titleBar(),
    userAgent: navigator.userAgent,
    size: { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio || 1 },
    page,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    meta,
    errors: recentErrors(),
  });
  const taken = shot.state === "taken" ? shot : undefined;
  const address = issueAddress(fields, details, taken !== undefined);
  const send = useSendKeys();

  const set = (name: keyof BugReportFields) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setFields((current) => ({ ...current, [name]: value }));
  };

  const copyScreenshot = async (shot: TakenShot) => {
    try {
      await copyImage(finalImage(shot));
      setSaid({ text: "The screenshot is copied: paste it into GitHub's form.", problem: false });
    } catch (error) {
      setSaid({ text: `The screenshot wasn't copied: ${errorMessage(error)}`, problem: true });
    }
  };

  const copyReport = async () => {
    try {
      await copyText(reportText(fields, details));
      setSaid({ text: "The report is copied as text, to keep and send later.", problem: false });
    } catch (error) {
      setSaid({ text: `The report wasn't copied: ${errorMessage(error)}`, problem: true });
    }
  };

  // The link opens the form itself; this copies the screenshot, in the same click, while the window still has the focus.
  // The report stays as it was, open, for another try or a copy: only Discard empties it.
  const opened = async () => {
    setSaid(null);
    setSent(null);
    if (taken) {
      try {
        await copyImage(finalImage(taken));
      } catch (error) {
        setSaid({ text: `GitHub's form is open in your browser, but the screenshot wasn't copied: ${errorMessage(error)} Try Copy screenshot, then paste it into the form.`, problem: true });
        return;
      }
    }
    setSent(taken ? "screenshot" : "form");
    if (address.cut) setSaid({ text: "The report was too long for GitHub's form and is cut off at the end. Copy report, and paste the rest into the form.", problem: true });
  };

  return (
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        happenedRef.current?.focus();
      }}
      onKeyDown={(event) => {
        if (send.pressed(event)) {
          event.preventDefault();
          linkRef.current?.click();
        }
        // Undo takes the last box away, while no field has the focus: in a field it's the field's own.
        if (event.key.toLowerCase() === "z" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !isTyping(event.target) && taken && taken.boxes.length > 0) {
          event.preventDefault();
          setBoxes(taken.boxes.slice(0, -1));
        }
      }}
    >
      <DialogHeader className="gap-1.5 border-b px-5 py-4">
        <DialogTitle className="flex items-center gap-2">
          <Bug className="size-4" aria-hidden />
          Report a bug
        </DialogTitle>
        <DialogDescription className="text-xs">
          Reports go to sluis's issues on GitHub, where anyone can read them, and sending one takes a GitHub account. sluis sends nothing itself: Open GitHub issue form opens the form in your browser with this report filled in, and copies the screenshot to paste there. Copy report keeps the text to send later.
        </DialogDescription>
      </DialogHeader>

      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bug-summary">Summary</Label>
          <Input id="bug-summary" value={fields.summary} onChange={set("summary")} placeholder="A short title for the problem (optional)" autoComplete="off" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bug-happened">What happened?</Label>
          <Textarea id="bug-happened" ref={happenedRef} value={fields.happened} onChange={set("happened")} placeholder="Describe the problem you saw" className="min-h-20" aria-describedby={send.words ? "bug-shortcut" : undefined} />
          {send.words && (
            <p id="bug-shortcut" className="text-xs text-muted-foreground">
              {send.words} opens GitHub's issue form.
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bug-steps">Steps to reproduce (optional)</Label>
            <Textarea id="bug-steps" value={fields.steps} onChange={set("steps")} placeholder="What did you do just before? A short list is enough." />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bug-expected">Expected result (optional)</Label>
            <Textarea id="bug-expected" value={fields.expected} onChange={set("expected")} placeholder="What did you expect to see?" />
          </div>
        </div>

        <section aria-labelledby="bug-screenshot" className="flex flex-col gap-1.5">
          <h3 id="bug-screenshot" className="text-sm leading-none font-medium">
            Screenshot (optional)
          </h3>
          <Screenshot shot={shot} take={take} remove={remove} setBoxes={setBoxes} copy={(taken) => void copyScreenshot(taken)} />
        </section>

        <details className="group rounded-md border">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-1.5 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
            Technical details
          </summary>
          <div className="flex flex-col gap-2 border-t px-3 py-2">
            <p className="text-xs text-muted-foreground">Added to the report: the version, the system, the page without its filters, how many projects each tool has, and the errors this window met. Look them over before you submit: reports are public.</p>
            <Code code={details} label="Technical details" wrap className="max-h-60" />
          </div>
        </details>
      </div>

      <div className="flex flex-col gap-2 border-t px-5 py-3">
        {said && (
          <p role={said.problem ? "alert" : "status"} className={said.problem ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {said.text}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <Button variant="ghost" size="sm" onClick={discard} title="Empty the report and close it">
            Discard
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
            <Button variant="outline" size="sm" onClick={() => void copyReport()}>
              Copy report
            </Button>
            <Button asChild size="sm">
              <a ref={linkRef} href={address.url} target="_blank" rel="noreferrer noopener" onClick={() => void opened()}>
                {sent ? <Check aria-hidden /> : null}
                {sent === "screenshot" ? "Screenshot copied" : sent === "form" ? "Form opened" : "Open GitHub issue form"}
                {sent ? null : <ExternalLink aria-hidden />}
              </a>
            </Button>
            <span role="status" className="sr-only">
              {sent === "screenshot" ? "GitHub's issue form is open in your browser, and the screenshot is copied: paste it into the form." : sent === "form" ? "GitHub's issue form is open in your browser." : ""}
            </span>
          </div>
        </div>
      </div>
    </DialogContent>
  );
}

/** A small button with only an icon, named for a screen reader and in its tooltip. */
function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" className="text-muted-foreground" onClick={onClick} aria-label={label}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

interface ScreenshotProps {
  shot: Shot;
  take: () => void;
  remove: () => void;
  setBoxes: (boxes: Box[]) => void;
  copy: (shot: TakenShot) => void;
}

function Screenshot({ shot, take, remove, setBoxes, copy }: ScreenshotProps) {
  if (shot.state === "new" || shot.state === "taking") {
    return (
      <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
        Taking a screenshot of the window…
      </p>
    );
  }
  if (shot.state === "failed" || shot.state === "removed") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">{shot.state === "failed" ? `The screenshot didn't work: ${shot.reason}` : "No screenshot: the report goes without one."}</p>
        <Button variant="outline" size="xs" onClick={take}>
          {shot.state === "failed" ? "Try again" : "Take screenshot"}
        </Button>
      </div>
    );
  }
  return (
    <>
      <ScreenshotEditor
        url={shot.url}
        image={shot}
        alt="The window as it was when the report started"
        boxes={shot.boxes}
        onBoxes={setBoxes}
        actions={
          <>
            <IconButton label="Retake screenshot" onClick={take}>
              <RefreshCw />
            </IconButton>
            <IconButton label="Copy screenshot" onClick={() => copy(shot)}>
              <Copy />
            </IconButton>
            <IconButton label="Remove screenshot" onClick={remove}>
              <Trash2 />
            </IconButton>
          </>
        }
      />
      <p className="text-xs text-muted-foreground">Drag over it to hide a part in black, or to mark the problem in red; {isMac() ? "⌘Z" : "Ctrl+Z"} takes the last one away. It shows your work items, and stays on this computer until you copy it. Reports are public: hide what can't be shared.</p>
      {shot.drawn && <p className="text-xs text-muted-foreground">{shot.drawn}</p>}
    </>
  );
}
