/**
 * Updates in Settings, under About (PLAN.md M27, step 9d), in the app's own window only
 * (lib/updates.ts); in a browser nothing here shows:
 *
 * - What's going on (up to date, downloading and how far, ready, or why the last look failed),
 *   Check for updates, and Restart to update once a version is downloaded.
 * - Look for new versions: when sluis looks, as VS Code's `update.mode`. The shell keeps the
 *   choice beside the data folder, so it holds before the backend is up.
 *
 * Nothing restarts by itself: the restart is a click here, in the top bar or in the command menu.
 */
import { Loader2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage } from "@/lib/format";
import { canLook, UPDATE_MODES, updateLine, updateModeSchema, useUpdates, type UpdateMode, type UpdateReport, type Updates } from "@/lib/updates";

/** About's part: how updates are going, then when sluis looks. Nothing in a browser, nor before the shell has answered. */
export function AboutUpdates() {
  const updates = useUpdates();
  const report = updates?.report;
  if (!updates || !report) return null;
  return (
    <>
      <UpdateStatus updates={updates} report={report} />
      {/* A copy that doesn't update itself has nothing to choose: its status says why. */}
      {report.state !== "off" && <UpdateMode updates={updates} report={report} />}
    </>
  );
}

/** What's going on, Check for updates, and Restart to update. */
function UpdateStatus({ updates, report }: { updates: Updates; report: UpdateReport }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Keeps "Looked 5 min ago" honest while the page sits open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const act = (action: () => Promise<void>) => () => {
    setProblem(null);
    action().catch((error: unknown) => setProblem(errorMessage(error)));
  };
  const busy = report.state === "looking" || report.state === "downloading" || report.state === "restarting";
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <p role="status" className="flex items-center gap-1.5 text-sm">
        {busy && <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
        <span className={report.state === "failed" && !report.offline ? "text-destructive" : undefined}>{updateLine(report, now)}</span>
      </p>
      {report.state !== "off" && (
        <div className="flex flex-wrap gap-2">
          {report.state === "ready" ? (
            <Button size="sm" onClick={act(updates.restart)}>
              Restart to update
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={!canLook(report)} onClick={act(updates.look)}>
              Check for updates
            </Button>
          )}
        </div>
      )}
      <Problem text={problem} />
    </div>
  );
}

/** Look for new versions: the mode. */
function UpdateMode({ updates, report }: { updates: Updates; report: UpdateReport }) {
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const pick = (mode: UpdateMode) => {
    setProblem(null);
    updates.setMode(mode).catch((error: unknown) => setProblem(errorMessage(error)));
  };
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id={id} className="text-sm">
          Look for new versions
        </span>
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
      </div>
      <p className="text-sm text-muted-foreground">
        {UPDATE_MODES[report.mode].description}{" "}
        {report.installs === "system"
          ? "Installed from a .deb or .rpm, sluis is updated by your system's own updater (apt or dnf): sluis only says when a new version is out."
          : "It never restarts by itself: you choose when, with Restart to update."}
      </p>
      <Problem text={problem} />
    </div>
  );
}
