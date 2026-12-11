/**
 * Updates in Settings, under About (PLAN.md M27, step 9d), in the app's own window only
 * (lib/updates.ts); in a browser About shows the version alone. Both sit in About's own list:
 *
 * - Version: Check for updates beside the version (Restart to update once one is downloaded),
 *   and what's going on in a line below it (up to date, downloading and how far, ready, or why
 *   the last look failed).
 * - Look for new versions, a row after Built: when sluis looks, as VS Code's `update.mode`. The
 *   shell keeps the choice beside the data folder, so it holds before the backend is up.
 *
 * Nothing restarts by itself: the restart is a click here, in the top bar or in the command menu.
 */
import { Loader2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/format";
import { canLook, UPDATE_MODES, updateLine, updateModeSchema, useUpdates, type UpdateMode } from "@/lib/updates";

/**
 * About's Version, in the app's own window: the version, with Check for updates beside it (or
 * Restart to update once a version is ready), and what's going on in a line below. In a browser,
 * or before the shell has answered, the version alone.
 */
export function VersionWithUpdates({ children }: { children: ReactNode }) {
  const updates = useUpdates();
  const report = updates?.report;
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Keeps "Looked 5 min ago" honest while the page sits open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  if (!updates || !report) return children;
  const act = (action: () => Promise<void>) => () => {
    setProblem(null);
    action().catch((error: unknown) => setProblem(errorMessage(error)));
  };
  const busy = report.state === "looking" || report.state === "downloading" || report.state === "restarting";
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {children}
        {report.state === "ready" ? (
          <Button size="xs" onClick={act(updates.restart)}>
            Restart to update
          </Button>
        ) : (
          report.state !== "off" && (
            <Button size="xs" variant="outline" disabled={!canLook(report)} onClick={act(updates.look)}>
              Check for updates
            </Button>
          )
        )}
      </div>
      <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {busy && <Loader2 className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
        <span className={report.state === "failed" && !report.offline ? "text-destructive" : undefined}>{updateLine(report, now)}</span>
      </p>
      <Problem text={problem} />
    </div>
  );
}

/**
 * About's Look for new versions row (a `dt` and its `dd`): the mode, and what it does. Nothing in
 * a browser, before the shell has answered, or in a copy that doesn't update itself, whose
 * Version already says why.
 */
export function UpdateModeRow() {
  const updates = useUpdates();
  const report = updates?.report;
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  if (!updates || !report || report.state === "off") return null;
  const pick = (mode: UpdateMode) => {
    setProblem(null);
    updates.setMode(mode).catch((error: unknown) => setProblem(errorMessage(error)));
  };
  return (
    <>
      <dt id={id} className="text-muted-foreground">
        Look for new versions
      </dt>
      <dd className="flex flex-col items-start gap-1">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={report.mode}
          aria-labelledby={id}
          onValueChange={(value) => {
            const mode = updateModeSchema.safeParse(value);
            if (mode.success && mode.data !== report.mode) pick(mode.data);
          }}
        >
          {updateModeSchema.options.map((mode) => (
            <ToggleGroupItem key={mode} value={mode} className="px-3">
              {UPDATE_MODES[mode].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">
          {UPDATE_MODES[report.mode].description}
          {report.installs === "system" && " Installed from a .deb or .rpm, sluis is updated by your system's own updater (apt or dnf), and only says when a new version is out."}
        </p>
        <Problem text={problem} />
      </dd>
    </>
  );
}
