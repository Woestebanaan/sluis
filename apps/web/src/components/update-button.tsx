/**
 * The top bar's part of updates (PLAN.md M27, step 9d), in the app's own window only
 * (lib/updates.ts): Restart to update once a new version is downloaded and its signature
 * checked, where VS Code marks its gear; and for a `.deb` or `.rpm`, that a new version is out,
 * which opens About. Nothing the rest of the time.
 */
import { Link } from "@tanstack/react-router";
import { CircleFadingArrowUp, Loader2 } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { errorMessage } from "@/lib/format";
import { useUpdates } from "@/lib/updates";

const SIZE = "h-8 gap-1.5 px-2 text-xs title-bar:h-6";

export function UpdateButton() {
  const updates = useUpdates();
  const report = updates?.report;
  if (!updates || !report) return null;
  if (report.state === "ready" || report.state === "restarting") {
    const restarting = report.state === "restarting";
    const restart = () =>
      void updates.restart().catch((error: unknown) => toast.add({ type: "error", title: "sluis didn't restart", description: errorMessage(error), timeout: 0, priority: "high" }));
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="outline" size="sm" className={SIZE} disabled={restarting} onClick={restart} aria-label={restarting ? `Restarting as sluis ${report.version}` : `Restart to update to sluis ${report.version}`}>
            {restarting ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none title-bar:size-3.5" /> : <CircleFadingArrowUp className="size-4 text-primary title-bar:size-3.5" />}
            <span className="hidden whitespace-nowrap md:inline">{restarting ? "Restarting…" : "Restart to update"}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end" className="max-w-64">
          {restarting ? `Restarting as sluis ${report.version}.` : `sluis ${report.version} is downloaded. Restart to update: what's under way finishes first.`}
        </TooltipContent>
      </Tooltip>
    );
  }
  if (report.state === "available") {
    return (
      <Button variant="ghost" size="sm" className={`${SIZE} font-normal text-muted-foreground`} asChild>
        <Link to="/settings" search={{ section: "about" }} aria-label={`sluis ${report.version} is out. Open About.`}>
          <CircleFadingArrowUp className="size-4 title-bar:size-3.5" />
          <span className="hidden whitespace-nowrap md:inline">sluis {report.version} is out</span>
        </Link>
      </Button>
    );
  }
  return null;
}
