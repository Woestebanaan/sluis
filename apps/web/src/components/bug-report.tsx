/**
 * Report a bug (PLAN.md section 15, "Reporting a bug"): the top bar's small bug beside Sync
 * now, and the dialog it opens, also from the command menu's Report a bug (`startBugReport`).
 * A click takes a screenshot of the window first, before the dialog opens (lib/screenshot.ts: in the app's own window the window's own pixels, from the
 * shell), and Retake closes the dialog while it takes another. In the dialog I say what
 * happened, and can hide parts of the screenshot under black boxes and mark the problem with red
 * frames (screenshot-editor.tsx). Open GitHub issue form opens sluis's new-issue form in my
 * browser with the report filled in (lib/bug-report.ts; in the app's own window the shell hands
 * the link to my browser, main.rs's for_my_browser) and copies the screenshot, boxes burnt in,
 * to paste into it. sluis sends nothing itself and holds no GitHub token. Closing the dialog
 * keeps what I wrote, the screenshot and its boxes for next time; Discard, or a report that went
 * out whole, starts a new one.
 */
import { useLocation } from "@tanstack/react-router";
import { Bug, ChevronRight, ExternalLink, Loader2, SquareDashedMousePointer } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { AnnotatedImage, ScreenshotEditor } from "@/components/screenshot-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EMPTY_REPORT, issueAddress, reportText, technicalDetails, type BugReportFields } from "@/lib/bug-report";
import { errorMessage } from "@/lib/format";
import { isMac } from "@/lib/keys";
import { useMeta } from "@/lib/queries";
import { recentErrors } from "@/lib/recent-errors";
import { copyImage, copyText, takeScreenshot, withBoxes, type Screenshot as Taken } from "@/lib/screenshot";
import type { Box } from "@/lib/screenshot-boxes";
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
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          {/*
           * While it takes the screenshot it looks the same, since it's in the screenshot, and only
           * the pointer says so. aria-disabled, not disabled: a click then doesn't fall through to
           * the title bar's drag region (as in top-bar.tsx).
           */}
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground title-bar:size-6 aria-busy:cursor-progress" onClick={() => void openReport()} aria-label="Report a bug" aria-busy={(taking && !open) || undefined} aria-disabled={(taking && !open) || undefined}>
            <Bug className="size-4 title-bar:size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          Report a bug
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
  /** Empties the report and closes it: Discard, and the form opened with the whole report and the screenshot copied, when it's GitHub's. */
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
  const shortcut = `${isMac() ? "⌘" : "Ctrl+"}Enter`;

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
  const opened = async () => {
    if (taken) {
      try {
        await copyImage(finalImage(taken));
      } catch (error) {
        setSaid({ text: `GitHub's form is open in your browser, but the screenshot wasn't copied: ${errorMessage(error)} Try Copy screenshot, then paste it into the form.`, problem: true });
        return;
      }
    }
    if (address.cut) {
      setSaid({ text: "GitHub's form is open in your browser, but the report was too long for it and is cut off at the end. Copy report, and paste the rest into the form.", problem: true });
      return;
    }
    toast.add({
      type: "success",
      title: "GitHub's issue form is open in your browser",
      description: taken ? "The screenshot is copied: paste it into the form where it says so, then submit." : "Look it over there, then submit.",
    });
    discard();
  };

  return (
    <DialogContent
      className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        happenedRef.current?.focus();
      }}
      onKeyDown={(event) => {
        // Keys pressed in the editor over this dialog reach here too, through React's portal: those aren't this dialog's.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          linkRef.current?.click();
        }
      }}
    >
      <DialogHeader className="border-b p-6 pb-4">
        <DialogTitle className="flex items-center gap-2">
          <Bug className="size-5" aria-hidden />
          Report a bug
        </DialogTitle>
        <DialogDescription>
          A report goes to sluis's issues on GitHub, where anyone can read it; sending one takes a GitHub account. sluis sends nothing itself: Open GitHub issue form opens the form in your browser with this report filled in, and copies the screenshot to paste into it. Offline, or GitHub doesn't open? Copy report keeps the text to send later.
        </DialogDescription>
      </DialogHeader>

      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-6">
        <div className="flex flex-col gap-2">
          <Label htmlFor="bug-summary">Summary</Label>
          <Input id="bug-summary" value={fields.summary} onChange={set("summary")} placeholder="A short title for the problem (optional)" autoComplete="off" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="bug-happened">What happened?</Label>
          <Textarea id="bug-happened" ref={happenedRef} value={fields.happened} onChange={set("happened")} placeholder="Describe the problem you saw" className="min-h-24" aria-describedby="bug-shortcut" />
          <p id="bug-shortcut" className="text-xs text-muted-foreground">
            {shortcut} opens GitHub's issue form.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="bug-steps">Steps to reproduce (optional)</Label>
          <Textarea id="bug-steps" value={fields.steps} onChange={set("steps")} placeholder="What did you do just before the problem? A short list is enough." />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="bug-expected">Expected result (optional)</Label>
          <Textarea id="bug-expected" value={fields.expected} onChange={set("expected")} placeholder="What did you expect to see?" />
        </div>

        <section aria-labelledby="bug-screenshot" className="flex flex-col gap-2">
          <h3 id="bug-screenshot" className="text-sm leading-none font-medium">
            Screenshot (optional)
          </h3>
          <Screenshot shot={shot} take={take} remove={remove} setBoxes={setBoxes} copy={(taken) => void copyScreenshot(taken)} />
        </section>

        <details className="group rounded-md border">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 px-3 py-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
            Technical details
          </summary>
          <div className="flex flex-col gap-2 border-t px-3 py-2">
            <p className="text-xs text-muted-foreground">Added to the report: the version, the system, the page without its filters, how many projects each tool has, and the errors this window met. Look them over before you submit: reports are public.</p>
            <pre className="max-h-60 overflow-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap" aria-label="Technical details">
              {details}
            </pre>
          </div>
        </details>
      </div>

      <div className="flex flex-col gap-2 border-t p-4">
        {said && (
          <p role={said.problem ? "alert" : "status"} className={said.problem ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {said.text}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
          <Button variant="ghost" onClick={discard} title="Empty the report and close it">
            Discard
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:ml-auto sm:flex-row">
            <Button variant="outline" onClick={() => void copyReport()}>
              Copy report
            </Button>
            <Button asChild>
              <a ref={linkRef} href={address.url} target="_blank" rel="noreferrer noopener" onClick={() => void opened()}>
                Open GitHub issue form
                <ExternalLink aria-hidden />
              </a>
            </Button>
          </div>
        </div>
      </div>
    </DialogContent>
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
  const [editing, setEditing] = useState(false);
  if (shot.state === "new" || shot.state === "taking") {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        Taking a screenshot of the window…
      </p>
    );
  }
  if (shot.state === "failed" || shot.state === "removed") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted-foreground">{shot.state === "failed" ? `The screenshot didn't work: ${shot.reason}` : "No screenshot: the report goes without one."}</p>
        <Button variant="outline" size="sm" onClick={take}>
          {shot.state === "failed" ? "Try again" : "Take screenshot"}
        </Button>
      </div>
    );
  }
  const hidden = shot.boxes.filter((box) => box.kind === "hide").length;
  return (
    <div className="flex flex-col items-start gap-2">
      <AnnotatedImage url={shot.url} image={shot} boxes={shot.boxes} alt="The window as it was when the report started" className="w-full max-w-xl" />
      <p className="text-sm text-muted-foreground">
        {hidden > 0
          ? `${hidden === 1 ? "One part is" : `${hidden} parts are`} hidden under black, in the image itself. Reports are public: look the rest over too before you attach it.`
          : "It shows the window as it was, your work items included, and stays here until you copy it. Reports are public: hide what can't be shared before you attach it."}
      </p>
      {shot.drawn && <p className="text-sm text-muted-foreground">{shot.drawn}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
          <SquareDashedMousePointer aria-hidden />
          Hide or mark parts…
        </Button>
        <Button variant="outline" size="sm" onClick={take}>
          Retake screenshot
        </Button>
        <Button variant="outline" size="sm" onClick={remove}>
          Remove screenshot
        </Button>
        <Button variant="outline" size="sm" onClick={() => copy(shot)}>
          Copy screenshot
        </Button>
      </div>
      <ScreenshotEditor open={editing} onOpenChange={setEditing} url={shot.url} image={shot} boxes={shot.boxes} onBoxes={setBoxes} />
    </div>
  );
}
