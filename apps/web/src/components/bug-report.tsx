/**
 * Report a bug (PLAN.md section 15, "Reporting a bug"): the top bar's small bug beside Sync
 * now, and the dialog it opens. The dialog takes a screenshot of the page as it was
 * (lib/screenshot.ts) and asks what happened; Open GitHub issue form opens sluis's new-issue
 * form in my browser with the report filled in (lib/bug-report.ts; in the app's own window the
 * shell hands the link to my browser, main.rs's for_my_browser) and copies the screenshot to
 * paste into it. sluis sends nothing itself and holds no GitHub token. Closing the dialog keeps
 * what I wrote and the screenshot for next time; Discard, or a report that went out whole,
 * starts a new one.
 */
import { useLocation } from "@tanstack/react-router";
import { Bug, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { copyImage, copyText, takeScreenshot } from "@/lib/screenshot";
import { titleBar } from "@/lib/title-bar";

/** The report's screenshot: none asked for yet in a new report, being taken, taken, failed, or removed. */
type Shot =
  | { state: "new" }
  | { state: "taking" }
  | { state: "taken"; image: Blob; url: string }
  | { state: "failed"; reason: string }
  | { state: "removed" };

/** The top bar's bug and the report it opens, kept while the dialog is closed. */
export function BugReport() {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<BugReportFields>(EMPTY_REPORT);
  const [shot, setShot] = useState<Shot>({ state: "new" });
  // Only the newest screenshot asked for counts: a Retake while one is under way wins.
  const asked = useRef(0);

  // A screenshot's image is let go once another takes its place, and when the bar goes.
  useEffect(() => () => {
    if (shot.state === "taken") URL.revokeObjectURL(shot.url);
  }, [shot]);

  const take = () => {
    const mine = ++asked.current;
    setShot({ state: "taking" });
    takeScreenshot().then(
      (image) => {
        if (mine === asked.current) setShot({ state: "taken", image, url: URL.createObjectURL(image) });
      },
      (error: unknown) => {
        if (mine === asked.current) setShot({ state: "failed", reason: errorMessage(error, "The page couldn't be drawn.") });
      },
    );
  };

  const openReport = () => {
    // A new report starts with the page as it is, under the dialog that's opening; a kept one keeps its own.
    if (shot.state === "new") take();
    setOpen(true);
  };

  const discard = () => {
    asked.current++;
    setFields(EMPTY_REPORT);
    setShot({ state: "new" });
    setOpen(false);
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground title-bar:size-6" onClick={openReport} aria-label="Report a bug">
            <Bug className="size-4 title-bar:size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          Report a bug
        </TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <BugReportDialog fields={fields} setFields={setFields} shot={shot} take={take} remove={() => setShot({ state: "removed" })} discard={discard} />}
      </Dialog>
    </>
  );
}

interface DialogProps {
  fields: BugReportFields;
  setFields: (change: (fields: BugReportFields) => BugReportFields) => void;
  shot: Shot;
  take: () => void;
  remove: () => void;
  /** Empties the report and closes it: Discard, and the form opened with the whole report and the screenshot copied, when it's GitHub's. */
  discard: () => void;
}

function BugReportDialog({ fields, setFields, shot, take, remove, discard }: DialogProps) {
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

  const copyScreenshot = async (image: Blob) => {
    try {
      await copyImage(image);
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
        await copyImage(taken.image);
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
          <Screenshot shot={shot} take={take} remove={remove} copy={(image) => void copyScreenshot(image)} />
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
  copy: (image: Blob) => void;
}

function Screenshot({ shot, take, remove, copy }: ScreenshotProps) {
  if (shot.state === "new" || shot.state === "taking") {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
        Taking a screenshot of the page…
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
  return (
    <div className="flex flex-col items-start gap-2">
      <img src={shot.url} alt="The page as it was when the report started" className="max-h-80 max-w-full rounded-md border object-contain" />
      <p className="text-sm text-muted-foreground">It shows the page as it was, your work items included, and stays here until you copy it. Reports are public: attach it only if all of it can be shared.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={take}>
          Retake screenshot
        </Button>
        <Button variant="outline" size="sm" onClick={remove}>
          Remove screenshot
        </Button>
        <Button variant="outline" size="sm" onClick={() => copy(shot.image)}>
          Copy screenshot
        </Button>
      </div>
    </div>
  );
}
